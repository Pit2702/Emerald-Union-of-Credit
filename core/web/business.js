window.EUCBusiness = (function () {
  const { api, el, clear, formatMoney, formatDate, parseDollars, setMsg, newKey, kindLabel, statusPill } = EUC;
  const charts = EUC.charts;

  const TABS = [
    ["overview", "Overview"],
    ["analytics", "Analytics"],
    ["treasury", "Money"],
    ["credit", "Credit Cards"],
    ["cards", "Cards"],
    ["loans", "Loans"],
    ["invoices", "Invoices"],
    ["payroll", "Payroll"],
    ["vending", "Vending"],
    ["officers", "Officers"],
  ];

  let profile = null;
  let corpList = [];
  let myInvoices = [];
  let currentCorpId = null;
  let corp = null;
  let invoices = [];
  let overview = null;
  let treasuryStatements = [];
  let treasuryHistory = [];
  let sectors = [];
  let vendingData = null;
  let loansData = null;
  let analyticsData = null;
  let creditData = null;
  let tab = "overview";
  let flash = "";
  let flashKind = "ok";
  let paintFn = null;

  function openAccounts() {
    return profile.accounts.filter((a) => a.status === "open");
  }

  function kindName(kind) {
    return kind === "savings" ? "Savings" : "Checking";
  }

  function fillAccounts(select, accounts, keep) {
    const previous = keep ? select.value : null;
    clear(select);
    for (const account of accounts) {
      select.append(el("option", { value: account.id, text: kindName(account.kind) + " / " + account.id + " (" + account.balance + ")" }));
    }
    if (previous && accounts.some((a) => a.id === previous)) select.value = previous;
  }

  function entryList(box, entries, emptyText) {
    if (!entries.length) {
      box.append(el("p", { class: "muted", text: emptyText }));
      return;
    }
    for (const entry of entries) {
      const positive = entry.amount_cents >= 0;
      const row = el("div", { class: "history-row" },
        el("div", { class: "what", text: kindLabel(entry.kind) + (entry.memo ? " / " + entry.memo : "") }),
        el("div", { class: "amount " + (positive ? "pos" : "neg"), text: (positive ? "+" : "") + entry.amount }),
        el("div", { class: "meta" }, formatDate(entry.created_at) + " / Balance after " + entry.balance_after + " ",
          el("a", { href: "/v1/entries/" + encodeURIComponent(entry.id) + "/receipt.pdf", text: "Receipt PDF" })));
      box.append(row);
    }
  }

  async function loadBase() {
    const [me, corpRes, invoiceRes, sectorRes] = await Promise.all([api("/v1/me"), api("/v1/corporations"), api("/v1/invoices"), api("/v1/business-sectors")]);
    profile = me;
    corpList = corpRes.corporations;
    myInvoices = invoiceRes.invoices;
    sectors = sectorRes.sectors || [];
    if (!currentCorpId || !corpList.some((c) => c.id === currentCorpId)) {
      currentCorpId = corpList.length ? corpList[0].id : null;
    }
  }

  async function loadCorp() {
    if (!currentCorpId) {
      corp = null;
      invoices = [];
      overview = null;
      treasuryStatements = [];
      treasuryHistory = [];
      vendingData = null;
      loansData = null;
      analyticsData = null;
      creditData = null;
      return;
    }
    const ov = await api("/v1/corporations/" + encodeURIComponent(currentCorpId) + "/overview");
    corp = ov.corporation;
    overview = ov;
    const treasuryId = corp.treasury.id;
    const [invRes, stRes, histRes, vendRes, loanRes, anRes, crRes] = await Promise.all([
      api("/v1/corporations/" + encodeURIComponent(currentCorpId) + "/invoices"),
      api("/v1/accounts/" + encodeURIComponent(treasuryId) + "/statements"),
      api("/v1/accounts/" + encodeURIComponent(treasuryId) + "/history?limit=25"),
      api("/v1/corporations/" + encodeURIComponent(currentCorpId) + "/vending"),
      api("/v1/corporations/" + encodeURIComponent(currentCorpId) + "/loans"),
      api("/v1/corporations/" + encodeURIComponent(currentCorpId) + "/analytics"),
      api("/v1/corporations/" + encodeURIComponent(currentCorpId) + "/credit"),
    ]);
    invoices = invRes.invoices;
    treasuryStatements = stRes.statements;
    treasuryHistory = histRes.entries;
    vendingData = vendRes;
    loansData = loanRes;
    analyticsData = anRes;
    creditData = crRes;
  }

  async function refresh() {
    const y = window.scrollY;
    await loadBase();
    await loadCorp();
    paintFn();
    window.scrollTo(0, y);
  }

  function work(fn, okFn) {
    return async () => {
      try {
        const res = await fn();
        flash = okFn(res);
        flashKind = "ok";
        await refresh();
      } catch (e) {
        flash = e.message;
        flashKind = "error";
        if (paintFn) paintFn();
      }
    };
  }

  function paintCorpList(box) {
    clear(box);
    if (!corpList.length) {
      box.append(el("p", { class: "muted", text: "You are not an officer of any corporation yet. Start one below." }));
      return;
    }
    const grid = el("div", { class: "biz-corp-grid" });
    for (const c of corpList) {
      const active = c.id === currentCorpId;
      grid.append(el("button", {
        class: "biz-corp" + (active ? " active" : ""), type: "button",
        onclick: async () => {
          if (c.id === currentCorpId) return;
          tab = "overview";
          flash = "";
          currentCorpId = c.id;
          await loadCorp();
          paintFn();
        },
      },
      el("span", { class: "biz-corp-name", text: c.name }),
      el("span", { class: "biz-corp-role", text: c.role + " / " + c.registration + " / " + (c.sector_name || "General") }),
      el("span", { class: "biz-corp-bal", text: c.treasury_balance })));
    }
    box.append(grid);
  }

  function paintMyInvoices(box) {
    clear(box);
    if (!myInvoices.length) {
      box.append(el("p", { class: "muted", text: "No invoices for you." }));
      return;
    }
    const rows = el("tbody");
    for (const invoice of myInvoices) {
      const actions = el("td");
      actions.append(el("a", { class: "btn ghost small", href: "/v1/invoices/" + encodeURIComponent(invoice.id) + "/pdf", text: "PDF" }), " ");
      if (invoice.status === "open") {
        actions.append(el("button", {
          class: "btn small gold", type: "button", text: "Pay invoice",
          onclick: async (event) => {
            const button = event.currentTarget;
            button.disabled = true;
            setMsg(document.getElementById("invoice-pay-msg"), "");
            try {
              const res = await api("/v1/invoices/" + encodeURIComponent(invoice.id) + "/pay", { method: "POST", body: { from_account: document.getElementById("pay-from").value, idempotency_key: newKey() } });
              await refresh();
              setMsg(document.getElementById("invoice-pay-msg"), "Invoice " + invoice.number + " paid. New balance: " + res.from.balance + ".", "ok");
            } catch (e) {
              setMsg(document.getElementById("invoice-pay-msg"), e.message, "error");
              button.disabled = false;
            }
          },
        }));
      }
      rows.append(el("tr", {},
        el("td", { text: invoice.corporation_name + " / " + invoice.number }),
        el("td", { class: "num", text: invoice.amount }),
        el("td", { text: invoice.memo || "" }),
        el("td", { text: invoice.due_at ? String(invoice.due_at).slice(0, 10) : "On receipt" }),
        el("td", {}, statusPill(invoice.overdue ? "overdue" : invoice.status)),
        actions));
    }
    box.append(el("div", { class: "table-wrap" },
      el("table", {},
        el("thead", {}, el("tr", {}, el("th", { text: "Invoice" }), el("th", { class: "num", text: "Amount" }), el("th", { text: "Memo" }), el("th", { text: "Due" }), el("th", { text: "Status" }), el("th", { text: "" }))),
        rows)));
  }

  function showErr(e) {
    flash = e.message;
    flashKind = "error";
    if (paintFn) paintFn();
  }

  function quickfact(value, label) {
    return el("div", {}, el("strong", { text: value }), label);
  }

  function paintOverview(panel) {
    const s = overview.invoices_summary;
    panel.append(
      el("div", { class: "quickfacts" },
        quickfact(corp.treasury.balance, "Treasury balance"),
        quickfact(s.open, "Open invoices (" + s.open_count + ")"),
        quickfact(s.overdue, "Overdue (" + s.overdue_count + ")"),
        quickfact(s.paid, "Paid invoices (" + s.paid_count + ")")),
      el("div", { class: "biz-panel-block" },
        el("h3", { text: "Public leaders board" }),
        el("p", { class: "hint", text: "Opt in to show this corporation on the public dashboard, the branch boards and the notice boards. The board shows the corporation name and treasury balance." }),
        el("label", { class: "wiz-radio" },
          el("input", {
            type: "checkbox", checked: corp.public_leaderboard === true ? true : null,
            onchange: async (event) => {
              const input = event.currentTarget;
              input.disabled = true;
              try {
                const res = await api("/v1/corporations/" + encodeURIComponent(currentCorpId) + "/leaderboard", { method: "POST", body: { is_public: input.checked } });
                corp = res.corporation;
                flash = corp.public_leaderboard ? "The corporation is now on the public leaders board." : "The corporation was removed from the public leaders board.";
                flashKind = "ok";
                paint();
                return;
              } catch (e) {
                input.checked = !input.checked;
                flash = e.message;
                flashKind = "error";
                paint();
              }
            },
          }),
          " Show the corporation on the public leaders board")),
      el("div", { class: "chart-grid" },
        el("div", { class: "chart-card" },
          el("h3", { text: "Money in and out" }),
          el("p", { class: "hint", text: "Treasury account, last 6 months." }),
          charts.bars({
            groups: overview.treasury_insights.months.map((m) => ({ label: m.label, values: [m.in_cents, m.out_cents] })),
            series: [{ name: "Money in", color: "#0f6742" }, { name: "Money out", color: "#c9a54e" }],
            label: "Treasury money in and out",
          })),
        el("div", { class: "chart-card" },
          el("h3", { text: "Where the money went" }),
          el("p", { class: "hint", text: "Money out of the treasury, last 180 days." }),
          charts.donut({
            slices: charts.topSlices(overview.treasury_insights.categories),
            centerLabel: "Money out",
            centerValue: formatMoney(overview.treasury_insights.totals.out_cents),
          }))),
      (() => {
        const box = el("div", { class: "entry-list" });
        const block = el("div", { class: "biz-panel-block" }, el("h3", { text: "Recent treasury activity" }), box);
        entryList(box, overview.recent_entries, "No treasury activity yet.");
        return block;
      })());
  }

  function paintTreasury(panel) {
    const canBank = corp.your_role === "director" || corp.your_role === "treasurer";
    if (canBank) {
      const toInput = el("input", { placeholder: "handle or ACC-123456", autocomplete: "off" });
      const amountInput = el("input", { inputmode: "decimal", placeholder: "100.00" });
      const memoInput = el("input", { placeholder: "Memo (optional)", maxlength: "140" });
      const msg = el("p", { class: "msg" });
      panel.append(el("div", { class: "biz-panel-block" },
        el("h3", { text: "Send from treasury" }),
        el("p", { class: "hint", text: "Pay a member or another account from the corporation treasury." }),
        el("div", { class: "row" },
          el("div", { class: "field grow" }, el("label", { text: "Pay to (handle or account)" }), toInput),
          el("div", { class: "field" }, el("label", { text: "Amount (dollars)" }), amountInput),
          el("div", { class: "field grow" }, el("label", { text: "Memo" }), memoInput),
          el("button", {
            class: "btn gold", type: "button", text: "Send from treasury",
            onclick: async (event) => {
              const button = event.currentTarget;
              setMsg(msg, "");
              const cents = parseDollars(amountInput.value);
              if (cents === null || cents <= 0) { setMsg(msg, "Enter an amount like 100.00.", "error"); return; }
              const to = toInput.value.trim();
              if (!to) { setMsg(msg, "Enter a handle or account.", "error"); return; }
              const body = { amount_cents: cents, memo: memoInput.value.trim(), idempotency_key: newKey() };
              if (/^ACC-\d{6}$/i.test(to)) body.to_account = to.toUpperCase();
              else body.to_handle = to.replace(/^@/, "");
              button.disabled = true;
              try {
                const res = await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/transfers", { method: "POST", body });
                flash = "Sent " + formatMoney(res.amount_cents) + " from the treasury. New treasury balance: " + res.from.balance + ".";
                flashKind = "ok";
                await refresh();
              } catch (e) {
                setMsg(msg, e.message, "error");
                button.disabled = false;
              }
            },
          })),
        msg));
    }
    const today = new Date().toISOString().slice(0, 10);
    const stStart = el("input", { type: "date", value: today.slice(0, 8) + "01", max: today });
    const stEnd = el("input", { type: "date", value: today, max: today });
    const stTitle = el("input", { placeholder: "Label (optional)", maxlength: "80" });
    const stMsg = el("p", { class: "msg" });
    const stGen = canBank ? el("div", { class: "stack", style: "margin-bottom: 12px;" },
      el("p", { class: "hint", text: "Make a treasury statement for any date range at any time. It is saved as a PDF and CSV file." }),
      el("div", { class: "row" },
        el("div", { class: "field grow" }, el("label", { text: "From date" }), stStart),
        el("div", { class: "field grow" }, el("label", { text: "To date" }), stEnd),
        el("div", { class: "field grow" }, el("label", { text: "Label" }), stTitle),
        el("button", {
          class: "btn gold small", type: "button", text: "Generate statement",
          onclick: async (event) => {
            const button = event.currentTarget;
            setMsg(stMsg, "");
            if (!stStart.value || !stEnd.value) { setMsg(stMsg, "Pick a start date and an end date.", "error"); return; }
            button.disabled = true;
            try {
              const res = await api("/v1/accounts/" + encodeURIComponent(corp.treasury.id) + "/statements", { method: "POST", body: { start_date: stStart.value, end_date: stEnd.value, title: stTitle.value.trim() } });
              flash = "Treasury statement " + res.statement.id + " made for " + res.statement.period_start + " to " + res.statement.period_end + ".";
              flashKind = "ok";
              await refresh();
            } catch (e) { setMsg(stMsg, e.message, "error"); button.disabled = false; }
          },
        })),
      stMsg) : null;
    const exportRow = el("div", { class: "row biz-export" },
      el("a", { class: "btn ghost small", href: "/v1/accounts/" + encodeURIComponent(corp.treasury.id) + "/history.csv", text: "Download all activity (CSV)" }));
    const stBox = el("div");
    if (!treasuryStatements.length) stBox.append(el("p", { class: "muted", text: "No statements yet. Monthly statements are made on day 1, or make one now above." }));
    else {
      const rows = el("tbody");
      for (const s of treasuryStatements) {
        rows.append(el("tr", {},
          el("td", { text: s.kind === "custom" ? (s.title || "Custom") : "Monthly" }),
          el("td", { text: s.period_start + " to " + s.period_end }),
          el("td", { class: "num", text: s.opening }),
          el("td", { class: "num", text: s.closing }),
          el("td", { class: "num", text: s.movement }),
          el("td", {}, el("a", { href: "/v1/statements/" + encodeURIComponent(s.id) + ".pdf", text: "PDF" }), " / ", el("a", { href: "/v1/statements/" + encodeURIComponent(s.id) + ".csv", text: "CSV" }))));
      }
      stBox.append(el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Kind" }), el("th", { text: "Dates" }), el("th", { class: "num", text: "Opening" }), el("th", { class: "num", text: "Closing" }), el("th", { class: "num", text: "Change" }), el("th", { text: "Files" }))), rows)));
    }
    panel.append(el("div", { class: "biz-panel-block" }, el("h3", { text: "Statements and exports" }), stGen, exportRow, stBox));
    const histBox = el("div", { class: "entry-list" });
    entryList(histBox, treasuryHistory, "No treasury activity yet.");
    panel.append(el("div", { class: "biz-panel-block" }, el("h3", { text: "Recent treasury activity" }), histBox));
  }

  function paintInvoices(panel) {
    const canBank = corp.your_role === "director" || corp.your_role === "treasurer";
    if (!invoices.length) panel.append(el("p", { class: "muted", text: "No invoices yet." }));
    else {
      const rows = el("tbody");
      for (const invoice of invoices) {
        const actions = el("td", { class: "biz-actions" });
        actions.append(el("a", { class: "btn ghost small", href: "/v1/invoices/" + encodeURIComponent(invoice.id) + "/pdf", text: "PDF" }));
        if (invoice.status === "open" && canBank) {
          actions.append(el("button", {
            class: "btn danger small", type: "button", text: "Void",
            onclick: work(
              () => api("/v1/corporations/" + encodeURIComponent(corp.id) + "/invoices/" + encodeURIComponent(invoice.id) + "/void", { method: "POST", body: {} }),
              () => "Invoice " + invoice.number + " voided."),
          }));
        }
        rows.append(el("tr", {},
          el("td", { text: invoice.number }),
          el("td", { text: invoice.customer_handle ? "@" + invoice.customer_handle : "" }),
          el("td", { class: "num", text: invoice.amount }),
          el("td", { text: invoice.memo || "" }),
          el("td", { text: invoice.due_at ? String(invoice.due_at).slice(0, 10) : "On receipt" }),
          el("td", {}, statusPill(invoice.overdue ? "overdue" : invoice.status)),
          actions));
      }
      panel.append(el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Number" }), el("th", { text: "Customer" }), el("th", { class: "num", text: "Amount" }), el("th", { text: "Memo" }), el("th", { text: "Due" }), el("th", { text: "Status" }), el("th", { text: "" }))), rows)));
    }
    if (canBank) {
      const invCustomer = el("input", { placeholder: "customer handle", autocomplete: "off" });
      const invAmount = el("input", { inputmode: "decimal", placeholder: "50.00" });
      const invMemo = el("input", { placeholder: "What for (optional)", maxlength: "140" });
      const invDue = el("input", { inputmode: "numeric", placeholder: "Days", value: "30" });
      const msg = el("p", { class: "msg" });
      panel.append(el("div", { class: "biz-panel-block" },
        el("h3", { text: "Send an invoice" }),
        el("div", { class: "row" },
          el("div", { class: "field grow" }, el("label", { text: "Customer handle" }), invCustomer),
          el("div", { class: "field" }, el("label", { text: "Amount (dollars)" }), invAmount),
          el("div", { class: "field grow" }, el("label", { text: "Memo" }), invMemo),
          el("div", { class: "field biz-narrow" }, el("label", { text: "Due in days" }), invDue),
          el("button", {
            class: "btn gold", type: "button", text: "Send invoice",
            onclick: async (event) => {
              const button = event.currentTarget;
              setMsg(msg, "");
              const cents = parseDollars(invAmount.value);
              if (cents === null || cents <= 0) { setMsg(msg, "Enter an amount like 50.00.", "error"); return; }
              if (!invCustomer.value.trim()) { setMsg(msg, "Enter the customer handle.", "error"); return; }
              button.disabled = true;
              try {
                const res = await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/invoices", { method: "POST", body: { customer_handle: invCustomer.value.trim(), amount_cents: cents, memo: invMemo.value.trim(), due_days: Number(invDue.value) || 30 } });
                flash = "Invoice " + res.invoice.number + " sent to @" + res.invoice.customer_handle + " for " + res.invoice.amount + ".";
                flashKind = "ok";
                await refresh();
              } catch (e) {
                setMsg(msg, e.message, "error");
                button.disabled = false;
              }
            },
          })),
        msg));
    }
  }

  function paintPayroll(panel) {
    const canBank = corp.your_role === "director" || corp.your_role === "treasurer";
    const runs = overview.payroll_runs || [];
    panel.append(el("div", { class: "biz-panel-block" }, el("h3", { text: "Payroll history" })));
    if (!runs.length) panel.append(el("p", { class: "muted", text: "No payroll runs yet." }));
    else {
      const rows = el("tbody");
      for (const run of runs) {
        rows.append(el("tr", {},
          el("td", { text: formatDate(run.created_at) }),
          el("td", { text: run.id }),
          el("td", { class: "num", text: String(run.recipient_count) }),
          el("td", { class: "num", text: run.total }),
          el("td", { class: "biz-mono", text: run.tx_id })));
      }
      panel.append(el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Date" }), el("th", { text: "Run" }), el("th", { class: "num", text: "People" }), el("th", { class: "num", text: "Total" }), el("th", { text: "Transaction" }))), rows)));
    }
    if (canBank) {
      const payrollBox = el("textarea", { rows: "4", placeholder: "One person per line: handle amount memo\nbob 30.00 June shift\ncarol 25.00" });
      const msg = el("p", { class: "msg" });
      panel.append(el("div", { class: "biz-panel-block" },
        el("h3", { text: "Run payroll from treasury" }),
        el("p", { class: "hint", text: "Each line pays one member. The whole run pays in one operation." }),
        el("div", { class: "field" }, el("label", { text: "Payroll list" }), payrollBox),
        el("div", { class: "row", style: "margin-top: 10px;" },
          el("button", {
            class: "btn gold", type: "button", text: "Pay everyone on the list",
            onclick: async (event) => {
              const button = event.currentTarget;
              setMsg(msg, "");
              const items = [];
              for (const raw of payrollBox.value.split("\n")) {
                const line = raw.trim();
                if (!line) continue;
                const parts = line.split(/\s+/);
                if (parts.length < 2) { setMsg(msg, "Each line needs a handle and an amount: " + line, "error"); return; }
                const cents = parseDollars(parts[1]);
                if (cents === null || cents <= 0) { setMsg(msg, "Bad amount in line: " + line, "error"); return; }
                items.push({ handle: parts[0].replace(/^@/, ""), amount_cents: cents, memo: parts.slice(2).join(" ") });
              }
              if (!items.length) { setMsg(msg, "Add at least one line to the payroll list.", "error"); return; }
              button.disabled = true;
              try {
                const res = await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/payroll", { method: "POST", body: { items, idempotency_key: newKey() } });
                flash = "Payroll paid " + res.count + " people, total " + res.total + ".";
                flashKind = "ok";
                await refresh();
              } catch (e) {
                setMsg(msg, e.message, "error");
                button.disabled = false;
              }
            },
          })),
        msg));
    }
  }

  function paintAnalytics(panel) {
    const d = analyticsData;
    if (!d) { panel.append(el("p", { class: "muted", text: "No analytics data yet." })); return; }
    panel.append(
      el("div", { class: "quickfacts" },
        quickfact(d.treasury_balance, "Treasury balance"),
        quickfact(d.totals.inflow, "Money in (12 months)"),
        quickfact(d.totals.outflow, "Money out (12 months)"),
        quickfact(d.totals.net, "Net change (12 months)"),
        quickfact(String(d.totals.entry_count), "Treasury entries")),
      el("div", { class: "chart-grid" },
        el("div", { class: "chart-card" },
          el("h3", { text: "12-month cash flow" }),
          el("p", { class: "hint", text: "Treasury money in and out each month." }),
          charts.bars({
            groups: d.months.map((m) => ({ label: m.label, values: [m.inflow_cents, m.outflow_cents] })),
            series: [{ name: "Money in", color: "#0f6742" }, { name: "Money out", color: "#c9a54e" }],
            label: "Treasury money in and out by month",
          })),
        el("div", { class: "chart-card" },
          el("h3", { text: "Spending by category" }),
          el("p", { class: "hint", text: "Money out of the treasury, last 180 days." }),
          d.totals.categories && d.totals.categories.length ? charts.donut({ slices: charts.topSlices(d.totals.categories), centerLabel: "Money out", centerValue: formatMoney(d.totals.outflow_cents) }) : el("p", { class: "muted", text: "No spending in the last 180 days." }))),
      el("div", { class: "biz-panel-block" },
        el("h3", { text: "Monthly breakdown" }),
        (() => {
          const monthRows = el("tbody");
          for (const m of d.months) monthRows.append(el("tr", { class: m.net_cents < 0 ? "neg-row" : "" }, el("td", { text: m.month }), el("td", { class: "num", text: m.inflow }), el("td", { class: "num", text: m.outflow }), el("td", { class: "num", text: m.net }), el("td", { class: "num", text: String(m.count) })));
          return el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Month" }), el("th", { class: "num", text: "Money in" }), el("th", { class: "num", text: "Money out" }), el("th", { class: "num", text: "Net" }), el("th", { class: "num", text: "Entries" }))), monthRows));
        })()),
      el("div", { class: "chart-grid" },
        el("div", { class: "biz-panel-block" },
          el("h3", { text: "Invoices" }),
          el("p", { class: "hint", text: d.invoices.collection_rate + "% of invoices paid (by value). " + d.invoices.open_count + " open for " + d.invoices.open + ", " + d.invoices.paid_count + " paid for " + d.invoices.paid + "." }),
          el("div", { class: "meter" }, el("div", { class: "meter-fill", style: "width: " + d.invoices.collection_rate + "%" }), el("span", { class: "meter-label", text: d.invoices.collection_rate + "% collected" })),
          el("p", { class: "hint", text: "Overdue: " + d.invoices.overdue + " / Void: " + d.invoices.void + " (" + d.invoices.void_count + ")" })),
        el("div", { class: "biz-panel-block" },
          el("h3", { text: "Top customers" }),
          d.top_customers.length ? el("div", { class: "table-wrap" }, el("table", {},
            el("thead", {}, el("tr", {}, el("th", { text: "Customer" }), el("th", { class: "num", text: "Invoices" }), el("th", { class: "num", text: "Total" }))),
            el("tbody", {}, d.top_customers.map((c) => el("tr", {}, el("td", { text: c.handle ? "@" + c.handle : "Removed member" }), el("td", { class: "num", text: String(c.count) }), el("td", { class: "num", text: c.total })))))) : el("p", { class: "muted", text: "No invoices yet." }))),
      el("div", { class: "quickfacts" },
        quickfact(d.payroll.total, "Payroll paid (" + d.payroll.runs + " runs, " + d.payroll.people + " people)"),
        quickfact(d.vending.sales, "Vending sales (" + d.vending.count + ")"),
        quickfact(d.debt.loans, "Business loans owed (" + d.debt.loan_count + ")"),
        quickfact(d.debt.credit_balance + " / " + d.debt.credit_limit, "Business credit cards used / limit"),
        quickfact(String(d.cards.active) + " / " + String(d.cards.frozen), "Active / frozen cards")));
  }

  function paintCredit(panel) {
    const c = creditData;
    if (!c) { panel.append(el("p", { class: "muted", text: "Business credit card data is not ready." })); return; }
    const products = c.credit_products || [];
    const activeProducts = new Set(c.accounts.filter((a) => a.status !== "closed").map((a) => a.product));
    const limitCents = c.accounts.reduce((s, a) => s + a.credit_limit_cents, 0);
    const balanceCents = c.accounts.reduce((s, a) => s + a.balance_cents, 0);
    const availableCents = c.accounts.reduce((s, a) => s + Math.max(0, a.credit_limit_cents - a.balance_cents), 0);
    panel.append(
      el("p", { class: "hint", text: "Business credit cards are for the corporation. Open Credit Card Business up to " + (products[0] ? products[0].max_limit : "") + " on a blue disk, or Credit Card Business Plus up to " + (products[1] ? products[1].max_limit : "") + " on a gold disk. Your limit is your credit at once. Pay from the Treasury Account. Directors and treasurers can issue cards to company officers." }),
      el("div", { class: "quickfacts" },
        quickfact(formatMoney(limitCents), "Highest limit"),
        quickfact(formatMoney(balanceCents), "Balance"),
        quickfact(formatMoney(availableCents), "Available"),
        quickfact((c.apr_bps / 100).toFixed(2) + "%", "APR"),
        quickfact(String(c.cards.length), "Company credit cards")));
    const pendingLimitByAccount = new Map();
    for (const r of c.limit_requests || []) if (r.status === "pending" && r.account_status === "active") pendingLimitByAccount.set(r.credit_account_id, r);
    for (const a of c.accounts) {
      const payMsg = el("p", { class: "msg" });
      const block = el("div", { class: "biz-panel-block" },
        el("h3", {}, a.id + " / " + a.product_name + " ", statusPill(a.status)),
        el("div", { class: "quickfacts" },
          quickfact(a.credit_limit, "Credit limit"),
          quickfact(a.balance, "Balance"),
          quickfact(a.available, "Available"),
          quickfact(a.apr_percent, "APR")),
        el("p", { class: "hint", text: "Opened " + formatDate(a.opened_at) + ". Statement day " + a.statement_day + ". There is no monthly fee." }));
      if (c.can_manage && a.status === "active" && a.balance_cents > 0) {
        const payAcct = el("select");
        for (const t of c.treasury_accounts) payAcct.append(el("option", { value: t.id, text: t.id + " / " + t.balance }));
        const payAmt = el("input", { inputmode: "decimal", value: (a.balance_cents / 100).toFixed(2), style: "max-width: 140px;" });
        block.append(el("div", { class: "row", style: "margin-top: 10px;" },
          el("div", { class: "field grow" }, el("label", { text: "Pay from treasury" }), payAcct),
          el("div", { class: "field" }, el("label", { text: "Amount (dollars)" }), payAmt),
          el("button", {
            class: "btn gold small", type: "button", text: "Pay credit card",
            onclick: async (event) => {
              const button = event.currentTarget;
              setMsg(payMsg, "");
              const cents = parseDollars(payAmt.value);
              if (cents === null || cents <= 0) { setMsg(payMsg, "Enter an amount like 100.00.", "error"); return; }
              button.disabled = true;
              try {
                const res = await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/credit/pay", { method: "POST", body: { credit_account_id: a.id, from_account: payAcct.value, amount_cents: cents, idempotency_key: newKey() } });
                flash = a.product_name + " payment sent. New balance: " + res.credit.balance + ".";
                flashKind = "ok";
                await refresh();
              } catch (e) { setMsg(payMsg, e.message, "error"); button.disabled = false; }
            },
          })), payMsg);
      }
      if (c.can_manage && a.status === "active" && pendingLimitByAccount.has(a.id)) {
        const pending = pendingLimitByAccount.get(a.id);
        block.append(el("div", { class: "limit-request", style: "margin-top: 12px;" },
          el("p", { class: "hint", text: "Limit request pending with staff: the corporation asked for " + pending.requested_limit + ". The current account and limit of " + a.credit_limit + " stay active while staff review it." })));
      } else if (c.can_manage && a.status === "active") {
        const limitMsg = el("p", { class: "msg" });
        const limitInput = el("input", { inputmode: "decimal", placeholder: ((a.credit_limit_cents + 100000) / 100).toFixed(2) });
        block.append(el("details", { class: "limit-request", style: "margin-top: 12px;" },
          el("summary", { text: "Request a higher credit limit" }),
          el("div", { class: "row", style: "margin-top: 8px;" },
            el("div", { class: "field grow" }, el("label", { text: "New credit limit (dollars)" }), limitInput),
            el("button", {
              class: "btn small", type: "button", text: "Request higher limit",
              onclick: async (event) => {
                const button = event.currentTarget;
                setMsg(limitMsg, "");
                const cents = parseDollars(limitInput.value);
                if (cents === null || cents <= 0) { setMsg(limitMsg, "Enter the new limit you want, like 20000.00.", "error"); return; }
                if (cents <= a.credit_limit_cents) { setMsg(limitMsg, "Enter a limit higher than the current limit of " + a.credit_limit + ".", "error"); return; }
                button.disabled = true;
                try {
                  const res = await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/credit/limit", { method: "POST", body: { credit_account_id: a.id, requested_limit_cents: cents } });
                  if (res.decision === "approved") flash = res.credit.product_name + " now has a limit of " + res.credit.credit_limit + ". The new account replaces the old account. Its balance and active cards moved to it.";
                  else flash = "The request for a limit of " + formatMoney(cents) + " is with staff for review. The current account and limit stay active until staff decide.";
                  flashKind = "ok";
                  await refresh();
                } catch (e) { setMsg(limitMsg, e.message, "error"); button.disabled = false; }
              },
            })),
          el("p", { class: "hint", text: "The new limit must be higher than " + a.credit_limit + ". We check the officer credit score and payment history at once. If the corporation qualifies, the new business credit account replaces the current one and its balance and active company cards move to it. If not, staff review the request and the current account stays active." }),
          limitMsg));
      }
      if (c.can_manage && a.status === "active") {
        const holder = el("input", { placeholder: "holder handle", autocomplete: "off" });
        const label = el("input", { placeholder: "Card name (optional)", maxlength: "40" });
        const pin = el("input", { inputmode: "numeric", maxlength: "4", placeholder: "4-digit PIN", autocomplete: "off" });
        const cardMsg = el("p", { class: "msg" });
        block.append(el("h3", { style: "margin-top: 12px;", text: "Issue a company credit card on this account" }),
          el("p", { class: "hint", text: "The card is a " + (a.product === "business_cashline" ? "gold" : "blue") + " disk in the holder's name. The card fee is free for company cards. The holder must be a company officer." }),
          el("div", { class: "row" },
            el("div", { class: "field grow" }, el("label", { text: "Holder handle" }), holder),
            el("div", { class: "field grow" }, el("label", { text: "Name" }), label),
            el("div", { class: "field biz-narrow" }, el("label", { text: "PIN" }), pin),
            el("button", {
              class: "btn gold small", type: "button", text: "Issue credit card",
              onclick: async (event) => {
                const button = event.currentTarget;
                setMsg(cardMsg, "");
                button.disabled = true;
                try {
                  const res = await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/credit/cards", { method: "POST", body: { credit_account_id: a.id, handle: holder.value.trim(), label: label.value.trim(), pin: pin.value.trim() } });
                  flash = a.product_name + " card issued to @" + (res.card.holder_handle || holder.value.trim()) + " ending " + res.card.last4 + ". Number: " + res.card.number + ", CVV " + res.card.cvv + ", expires " + res.card.expiry + ". Keep these details safe.";
                  flashKind = "ok";
                  await refresh();
                } catch (e) { setMsg(cardMsg, e.message, "error"); button.disabled = false; }
              },
            })), cardMsg);
      }
      panel.append(block);
    }
    const openBlock = el("div", { class: "biz-panel-block" }, el("h3", { text: "Open a business credit card" }));
    const openProducts = products.filter((p) => !activeProducts.has(p.id));
    if (c.can_manage && openProducts.length) {
      const productSelect = el("select", {}, openProducts.map((p) => el("option", { value: p.id, text: p.name + " (" + p.disk_color.toLowerCase() + " disk, up to " + p.max_limit + ")" })));
      const limitInput = el("input", { inputmode: "decimal", placeholder: "e.g. 10000.00", value: "10000.00" });
      const openMsg = el("p", { class: "msg" });
      const maxHint = el("p", { class: "hint" });
      const updateHint = () => {
        const chosen = openProducts.find((p) => p.id === productSelect.value) || openProducts[0];
        maxHint.textContent = "The limit is your credit at once. No staff approval is needed. " + chosen.name + " has a limit up to " + chosen.max_limit + " at " + (c.apr_bps / 100).toFixed(2) + "% APR.";
      };
      productSelect.addEventListener("change", updateHint);
      updateHint();
      openBlock.append(
        el("div", { class: "row" },
          el("div", { class: "field grow" }, el("label", { text: "Card" }), productSelect),
          el("div", { class: "field grow" }, el("label", { text: "Credit limit (dollars)" }), limitInput),
          el("button", {
            class: "btn gold", type: "button", text: "Open credit card",
            onclick: async (event) => {
              const button = event.currentTarget;
              setMsg(openMsg, "");
              const cents = parseDollars(limitInput.value);
              if (cents === null || cents <= 0) { setMsg(openMsg, "Enter a limit like 10000.00.", "error"); return; }
              button.disabled = true;
              try {
                const res = await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/credit/apply", { method: "POST", body: { product: productSelect.value, requested_limit_cents: cents } });
                flash = res.credit.product_name + " is open with a limit of " + res.credit.credit_limit + ". Issue a card to an officer below.";
                flashKind = "ok";
                await refresh();
              } catch (e) { setMsg(openMsg, e.message, "error"); button.disabled = false; }
            },
          })), maxHint, openMsg);
    } else if (c.can_manage) {
      openBlock.append(el("p", { class: "muted", text: "This corporation already has all business credit cards." }));
    } else {
      openBlock.append(el("p", { class: "hint", text: "Only a director or treasurer can open a business credit card, pay it or issue cards. You can see the account details." }));
    }
    panel.append(openBlock);
    const stBox = el("div", { class: "biz-panel-block" }, el("h3", { text: "Business credit card statements" }));
    if (!c.statements.length) stBox.append(el("p", { class: "muted", text: "No business credit card statements yet." }));
    else stBox.append(el("div", { class: "table-wrap" }, el("table", {},
      el("thead", {}, el("tr", {}, el("th", { text: "Period" }), el("th", { class: "num", text: "Balance" }), el("th", { class: "num", text: "Minimum due" }), el("th", { text: "Due" }), el("th", { text: "Status" }))),
      el("tbody", {}, c.statements.map((s) => el("tr", {}, el("td", { text: s.period_start + " to " + s.period_end }), el("td", { class: "num", text: s.statement_balance }), el("td", { class: "num", text: s.minimum_due }), el("td", { text: String(s.due_at).slice(0, 10) }), el("td", {}, statusPill(s.status))))))));
    panel.append(stBox);
  }

  function paintCards(panel) {
    const canBank = corp.your_role === "director" || corp.your_role === "treasurer";
    const cards = corp.cards || [];
    panel.append(el("p", { class: "hint", text: "Company cards are Debit Business cards on the Treasury Account and company credit cards on the business credit accounts. Directors and treasurers can freeze, replace, change the PIN, set limits, change ExpressPay, unlock and cancel company cards. Issue credit cards in the Credit Cards tab." }));
    if (!cards.length) panel.append(el("p", { class: "muted", text: "No company cards yet." }));
    for (const cardEl of cards) {
      const isDebit = cardEl.kind === "debit";
      const creditAccount = ((creditData && creditData.accounts) || []).find((a) => a.id === cardEl.credit_account_id);
      const kindName = isDebit ? "Debit Business" : (creditAccount ? creditAccount.product_name : (cardEl.kind === "credit" ? "Credit Card Business" : "Credit Card Business Plus"));
      const info = el("div", { class: "card-details" });
      const txBox = el("div", { class: "tx-list" });
      const actions = el("div", { class: "actions" });
      const status = cardEl.status;
      actions.append(el("button", {
        class: "btn ghost small", type: "button", text: "Details",
        onclick: async () => {
          if (info.childNodes.length) { clear(info); return; }
          try {
            const full = await api("/v1/cards/" + encodeURIComponent(cardEl.id));
            clear(info);
            info.append(el("p", { class: "hint", text: "Card number " + full.number + " / CVV " + full.cvv + " / expires " + full.expiry + " / " + kindName + " / ID " + full.id }));
          } catch (e) { showErr(e); }
        },
      }));
      actions.append(el("button", {
        class: "btn ghost small", type: "button", text: "Activity",
        onclick: async () => {
          if (txBox.childNodes.length) { clear(txBox); return; }
          try {
            const res = await api("/v1/cards/" + encodeURIComponent(cardEl.id) + "/transactions");
            clear(txBox);
            if (!res.transactions.length) txBox.append(el("p", { class: "hint", text: "No card payments yet." }));
            for (const t of res.transactions) txBox.append(el("div", { class: "history-row" },
              el("div", { class: "what", text: kindLabel(t.kind) + (t.memo ? " / " + t.memo : "") }),
              el("div", { class: "amount", text: t.amount }),
              el("div", { class: "meta", text: formatDate(t.created_at) + " / " + t.tx_id })));
          } catch (e) { showErr(e); }
        },
      }));
      if (canBank && (status === "active" || status === "frozen")) {
        actions.append(el("button", {
          class: "btn ghost small", type: "button", text: status === "frozen" ? "Unfreeze" : "Freeze",
          onclick: work(() => api("/v1/cards/" + encodeURIComponent(cardEl.id) + "/freeze", { method: "POST", body: { frozen: status !== "frozen" } }), () => "Card ending " + cardEl.last4 + (status === "frozen" ? " unfrozen." : " frozen.")),
        }));
        if (cardEl.pin_locked) {
          actions.append(el("button", {
            class: "btn ghost small", type: "button", text: "Unlock PIN",
            onclick: work(async () => {
              const password = window.prompt("Your account password");
              if (password === null) throw new Error("Unlock cancelled.");
              const pin = window.prompt("The 4-digit card PIN");
              if (pin === null) throw new Error("Unlock cancelled.");
              return api("/v1/cards/" + encodeURIComponent(cardEl.id) + "/unlock", { method: "POST", body: { password, pin } });
            }, () => "Card ending " + cardEl.last4 + " unlocked."),
          }));
        }
        actions.append(el("button", {
          class: "btn ghost small", type: "button", text: "Change PIN",
          onclick: work(async () => {
            const self = profile.member.handle === cardEl.holder_handle;
            let oldPin = "";
            if (self) {
              const entered = window.prompt("Current 4-digit PIN for your own card");
              if (entered === null) throw new Error("PIN change cancelled.");
              oldPin = entered;
            }
            const newPin = window.prompt("New 4-digit PIN");
            if (newPin === null) throw new Error("PIN change cancelled.");
            return api("/v1/cards/" + encodeURIComponent(cardEl.id) + "/pin", { method: "POST", body: { old_pin: oldPin, new_pin: newPin } });
          }, () => "PIN changed for card ending " + cardEl.last4 + "."),
        }));
        actions.append(el("button", {
          class: "btn ghost small", type: "button", text: "Limits",
          onclick: work(async () => {
            const dailyText = window.prompt("Daily card spending limit in dollars (0 = default, steps of $100, max $5,000)", String((cardEl.daily_limit_cents || 0) / 100));
            if (dailyText === null) throw new Error("Limit change cancelled.");
            const daily = parseDollars(dailyText || "0");
            if (daily === null) throw new Error("Enter a valid amount like 200.00.");
            const body = { daily_limit_cents: daily };
            if (isDebit) {
              const atmText = window.prompt("Daily ATM limit in dollars (0 = default, steps of $100, max $5,000)", String((cardEl.atm_daily_limit_cents || 0) / 100));
              if (atmText === null) throw new Error("Limit change cancelled.");
              const atm = parseDollars(atmText || "0");
              if (atm === null) throw new Error("Enter a valid amount like 200.00.");
              body.atm_daily_limit_cents = atm;
            }
            return api("/v1/cards/" + encodeURIComponent(cardEl.id) + "/limits", { method: "POST", body });
          }, () => "Card limits saved for card ending " + cardEl.last4 + "."),
        }));
        actions.append(el("button", {
          class: "btn ghost small", type: "button", text: cardEl.express_pay_enabled ? "Turn ExpressPay off" : "Turn ExpressPay on",
          onclick: work(() => api("/v1/cards/" + encodeURIComponent(cardEl.id) + "/express", { method: "POST", body: { enabled: !cardEl.express_pay_enabled } }), () => "ExpressPay " + (cardEl.express_pay_enabled ? "off" : "on") + " for card ending " + cardEl.last4 + "."),
        }));
        actions.append(el("button", {
          class: "btn ghost small", type: "button", text: "Replace card",
          onclick: work(async () => {
            if (!window.confirm("Replace card ending " + cardEl.last4 + "? The old card stops working. Company card replacement is free.")) throw new Error("Replace cancelled.");
            const pin = window.prompt("New 4-digit PIN for the replacement card");
            if (pin === null) throw new Error("Replace cancelled.");
            const res = await api("/v1/cards/" + encodeURIComponent(cardEl.id) + "/replace", { method: "POST", body: { pin } });
            return "Replacement card ending " + res.card.last4 + ". Number: " + res.card.number + ", CVV " + res.card.cvv + ", expires " + res.card.expiry + ". Keep these details safe.";
          }, (msg) => msg),
        }));
        actions.append(el("button", {
          class: "btn danger small", type: "button", text: "Cancel",
          onclick: async () => {
            if (!window.confirm("Cancel this company card?")) return;
            await work(() => api("/v1/cards/" + encodeURIComponent(cardEl.id) + "/cancel", { method: "POST", body: {} }), () => "Card ending " + cardEl.last4 + " cancelled.")();
          },
        }));
      }
      panel.append(el("div", { class: "card biz-card-item" },
        el("div", { class: "row", style: "justify-content: space-between; align-items: center;" },
          el("h3", { style: "margin: 0;", text: (cardEl.label || "Company card") + " / ends " + cardEl.last4 + " " }),
          statusPill(status)),
        el("div", { class: "quickfacts" },
          quickfact(kindName, "Kind"),
          quickfact(cardEl.holder_handle ? "@" + cardEl.holder_handle : "No holder", "Holder"),
          quickfact(cardEl.expiry, "Expires"),
          quickfact(cardEl.daily_limit_cents ? formatMoney(cardEl.daily_limit_cents) + " a day" : (isDebit ? "Account type default" : "No daily card limit"), "Spending limit"),
          quickfact(cardEl.express_pay_enabled ? "On" : "Off", "ExpressPay")),
        el("p", { class: "hint", text: isDebit ? "Debit Business card on the Treasury Account. Take a green disk and this card to a Card Desk to write a disk." : (cardEl.kind === "credit" ? "Blue disk on the corporation Credit Card Business. Take a blue disk and this card to a Card Desk to write a disk." : "Gold disk on the corporation Credit Card Business Plus. Take a gold disk and this card to a Card Desk to write a disk.") }),
        actions, info, txBox));
    }
    if (canBank) {
      const cardHandle = el("input", { placeholder: "holder handle", autocomplete: "off" });
      const cardLabel = el("input", { placeholder: "Card name", maxlength: "40" });
      const cardPin = el("input", { inputmode: "numeric", maxlength: "4", placeholder: "4-digit PIN", autocomplete: "off" });
      const cardLimit = el("input", { inputmode: "decimal", placeholder: "Daily limit (optional)" });
      const msg = el("p", { class: "msg" });
      panel.append(el("div", { class: "biz-panel-block" },
        el("h3", { text: "Issue a Debit Business card" }),
        el("p", { class: "hint", text: "The card pays from the Treasury Account. The card is a green disk. The card fee is free for company cards. The holder must be a company officer." }),
        el("div", { class: "row" },
          el("div", { class: "field grow" }, el("label", { text: "Holder handle" }), cardHandle),
          el("div", { class: "field grow" }, el("label", { text: "Name" }), cardLabel),
          el("div", { class: "field biz-narrow" }, el("label", { text: "PIN" }), cardPin),
          el("div", { class: "field" }, el("label", { text: "Limit a day (dollars)" }), cardLimit),
          el("button", {
            class: "btn gold", type: "button", text: "Issue debit card",
            onclick: async (event) => {
              const button = event.currentTarget;
              setMsg(msg, "");
              const body = { handle: cardHandle.value.trim(), label: cardLabel.value.trim(), pin: cardPin.value.trim() };
              if (cardLimit.value.trim()) {
                const cents = parseDollars(cardLimit.value);
                if (cents === null || cents <= 0) { setMsg(msg, "Daily limit must be an amount like 50.00.", "error"); return; }
                body.daily_limit_cents = cents;
              }
              button.disabled = true;
              try {
                const res = await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/cards", { method: "POST", body });
                flash = "Debit Business card issued ending " + res.card.last4 + ". Number: " + res.card.number + ", CVV " + res.card.cvv + ". Keep these details safe.";
                flashKind = "ok";
                await refresh();
              } catch (e) {
                setMsg(msg, e.message, "error");
                button.disabled = false;
              }
            },
          })),
        msg));
    }
  }

  function paintVending(panel) {
    const canBank = corp.your_role === "director" || corp.your_role === "treasurer";
    const machines = (vendingData && vendingData.machines) || [];
    const sales = (vendingData && vendingData.sales) || [];
    if (!machines.length) {
      panel.append(el("p", { class: "muted", text: "No vending machines linked to this corporation yet. Pair a vending machine in Settings as a director or treasurer." }));
      return;
    }
    for (const machine of machines) {
      const block = el("div", { class: "biz-panel-block" });
      block.append(
        el("h3", { text: machine.label || machine.id }),
        el("p", { class: "hint", text: "Machine " + machine.id + " / location " + (machine.location || "not set") + (machine.suspended ? " / SUSPENDED by staff" : "") + " / last seen " + (machine.last_seen_at ? formatDate(machine.last_seen_at) : "never") }));
      const active = machine.products.filter((p) => p.active);
      if (!active.length) block.append(el("p", { class: "muted", text: "No items for sale in this machine." }));
      else {
        const rows = el("tbody");
        for (const product of active) {
          const stockInput = el("input", { type: "number", min: "0", max: "100000", value: String(product.stock), style: "width: 80px;" });
          const actions = el("td", { class: "biz-actions" });
          if (canBank) {
            actions.append(stockInput, el("button", {
              class: "btn ghost small", type: "button", text: "Set stock",
              onclick: work(
                () => api("/v1/corporations/" + encodeURIComponent(corp.id) + "/vending/products/" + encodeURIComponent(product.id), { method: "POST", body: { stock: Number(stockInput.value) } }),
                () => "Stock for " + product.name + " updated."),
            }));
            actions.append(el("button", {
              class: "btn danger small", type: "button", text: "Remove",
              onclick: async () => {
                if (!window.confirm("Remove " + product.name + " from " + (machine.label || "the machine") + "?")) return;
                await work(
                  () => api("/v1/corporations/" + encodeURIComponent(corp.id) + "/vending/products/" + encodeURIComponent(product.id), { method: "DELETE", body: {} }),
                  () => product.name + " removed from sale.")();
              },
            }));
          }
          rows.append(el("tr", {},
            el("td", { text: product.name }),
            el("td", { class: "num", text: product.price }),
            el("td", { class: "num", text: String(product.stock) }),
            actions));
        }
        block.append(el("div", { class: "table-wrap" }, el("table", {},
          el("thead", {}, el("tr", {}, el("th", { text: "Item" }), el("th", { class: "num", text: "Price" }), el("th", { class: "num", text: "Stock" }), el("th", { text: "" }))),
          rows)));
        block.append(el("p", { class: "hint", text: "Update the stock here after you restock the machine, or set it to 0 to show the item as sold out." }));
      }
      if (canBank) {
        const itemName = el("input", { placeholder: "Item name", maxlength: "40" });
        const itemPrice = el("input", { inputmode: "decimal", placeholder: "2.50" });
        const itemStock = el("input", { inputmode: "numeric", placeholder: "10", value: "10" });
        const msg = el("p", { class: "msg" });
        block.append(el("div", { class: "biz-panel-block" },
          el("h3", { text: "Add an item" }),
          el("div", { class: "row" },
            el("div", { class: "field grow" }, el("label", { text: "Item name" }), itemName),
            el("div", { class: "field" }, el("label", { text: "Price (dollars)" }), itemPrice),
            el("div", { class: "field biz-narrow" }, el("label", { text: "Stock" }), itemStock),
            el("button", {
              class: "btn gold", type: "button", text: "Add item",
              onclick: async (event) => {
                const button = event.currentTarget;
                setMsg(msg, "");
                const name = itemName.value.trim();
                if (!name) { setMsg(msg, "Enter the item name.", "error"); return; }
                const cents = parseDollars(itemPrice.value);
                if (cents === null || cents <= 0) { setMsg(msg, "Enter a price like 2.50.", "error"); return; }
                const stock = Number(itemStock.value);
                if (!Number.isInteger(stock) || stock < 0) { setMsg(msg, "Stock must be a whole number from 0 up.", "error"); return; }
                button.disabled = true;
                try {
                  const res = await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/vending/" + encodeURIComponent(machine.id) + "/products", { method: "POST", body: { name, price_cents: cents, stock } });
                  flash = res.product.name + " added at " + res.product.price + " with " + res.product.stock + " in stock.";
                  flashKind = "ok";
                  await refresh();
                } catch (e) {
                  setMsg(msg, e.message, "error");
                  button.disabled = false;
                }
              },
            })),
          msg));
      }
      panel.append(block);
    }
    const salesBlock = el("div", { class: "biz-panel-block" }, el("h3", { text: "Recent vending sales" }));
    if (!sales.length) salesBlock.append(el("p", { class: "muted", text: "No vending sales yet." }));
    else {
      const rows = el("tbody");
      for (const sale of sales) {
        rows.append(el("tr", {},
          el("td", { text: formatDate(sale.created_at) }),
          el("td", { text: sale.item_name }),
          el("td", { class: "num", text: sale.amount }),
          el("td", { text: sale.device_label || sale.device_id || "" }),
          el("td", { text: sale.handle ? "@" + sale.handle : "" }),
          el("td", { class: "biz-mono", text: sale.pickup_code })));
      }
      salesBlock.append(el("div", { class: "table-wrap" }, el("table", {},
        el("thead", {}, el("tr", {}, el("th", { text: "Date" }), el("th", { text: "Item" }), el("th", { class: "num", text: "Amount" }), el("th", { text: "Machine" }), el("th", { text: "Member" }), el("th", { text: "Pickup code" }))),
        rows)));
    }
    panel.append(salesBlock);
  }

  function paintLoans(panel) {
    const data = loansData;
    if (!data) {
      panel.append(el("p", { class: "muted", text: "No business loan information for this corporation." }));
      return;
    }
    const s = data.summary;
    const o = data.options;
    const canBank = data.corporation.role === "director" || data.corporation.role === "treasurer";
    const base = "/v1/corporations/" + encodeURIComponent(data.corporation.id) + "/loans";
    const autoText = s.auto_approval_limit_cents > 0
      ? "Requests up to " + s.auto_approval_limit + " within the debt limit are approved at once. Other requests go to staff review."
      : "Your score is under 620, so requests go to staff review.";
    panel.append(
      el("div", { class: "quickfacts" },
        quickfact(s.business_debt, "Business debt owed"),
        quickfact(s.available_debt, "Debt left within your limit"),
        quickfact(String(s.active_loans) + " / " + String(s.max_active_loans), "Active business loans"),
        quickfact(s.debt_limit, "Business debt limit for your score"),
        quickfact(String(s.credit_score), "Your credit score (applying officer)")),
      el("p", { class: "hint", text: "A director or treasurer applies for the corporation. Borrow from " + o.min + " up to your business debt limit for " + o.terms[0] + " to " + o.terms[o.terms.length - 1] + " months. The base APR is 9.99% and depends on the applying officer's credit score, account type, amount and term. " + autoText + " Monthly payments come from the Treasury Account. The grace period is " + o.grace_days + " days. A late payment adds the larger of $10 or 1% of the payment. Paying off early is free. Two missed payments put the loan in default and freeze the Treasury Account for staff review. Officers' personal accounts are not frozen." }));
    if (data.corporation.flagged) {
      panel.append(el("p", { class: "notice", text: "This corporation is flagged because a business loan is in default. Staff must clear the default before the corporation can borrow again or send money from the Treasury Account." }));
    }
    if (data.corporation.treasury.status !== "open") {
      panel.append(el("p", { class: "notice", text: "The Treasury Account is frozen: it can receive money but cannot send it. Staff can open it again after review." }));
    }
    if (data.pending_cheques.length) {
      const box = el("div", { class: "biz-panel-block" }, el("h3", { text: "Cheques to deposit" }));
      for (const c of data.pending_cheques) {
        const row = el("div", { class: "history-row" },
          el("div", { class: "what", text: c.amount + " / cheque " + c.id + (c.memo ? " / " + c.memo : "") }),
          el("div", { class: "meta", text: "Certified cheque payable to " + data.corporation.name + ". Deposit it to the Treasury Account " + data.corporation.treasury.id + "." }));
        if (canBank) {
          row.append(el("button", {
            class: "btn small gold", type: "button", text: "Deposit to Treasury Account",
            onclick: work(
              () => api("/v1/cheques/" + encodeURIComponent(c.id) + "/deposit", { method: "POST", body: { account_id: data.corporation.treasury.id } }),
              () => "Cheque " + c.id + " deposited to the Treasury Account."),
          }));
        }
        box.append(row);
      }
      panel.append(box);
    }

    if (canBank) {
      if (s.active_loans >= s.max_active_loans) {
        panel.append(el("p", { class: "muted", text: "This corporation holds the maximum of " + s.max_active_loans + " active business loans. Pay off a loan before you apply for another." }));
      } else {
        const amountInput = el("input", { inputmode: "decimal", value: "5000.00" });
        const termSelect = el("select");
        for (const m of o.terms) termSelect.append(el("option", { value: String(m), text: m + " months" }));
        termSelect.value = "12";
        const purposeInput = el("input", { maxlength: "140", placeholder: "e.g. New oven or stock" });
        const payoutSelect = el("select", {},
          el("option", { value: "treasury", text: "Pay to the corporation Treasury Account" }),
          el("option", { value: "cheque", text: "Certified loan cheque printed at an ATM" }));
        const quoteBox = el("div", { class: "quickfacts hidden" });
        const msg = el("p", { class: "msg", role: "status" });
        const showQuote = async () => {
          const cents = parseDollars(amountInput.value);
          if (cents === null || cents <= 0) { setMsg(msg, "Enter an amount like 5000.00.", "error"); return; }
          clear(quoteBox);
          try {
            const q = await api(base + "/quote", { method: "POST", body: { amount_cents: cents, term_months: Number(termSelect.value) } });
            quoteBox.append(
              el("span", {}, el("strong", { text: q.apr_percent }), "APR"),
              el("span", {}, el("strong", { text: q.monthly_payment }), "Monthly payment"),
              el("span", {}, el("strong", { text: q.total_interest }), "Total interest"),
              el("span", {}, el("strong", { text: q.total_repay }), "Total to repay"),
              el("span", {}, el("strong", { text: formatMoney(q.available_debt_cents) }), "Debt left in your limit"));
            quoteBox.classList.remove("hidden");
            setMsg(msg, "");
          } catch (e) { setMsg(msg, e.message, "error"); }
        };
        const form = el("form", {
          class: "stack",
          onsubmit: async (event) => {
            event.preventDefault();
            setMsg(msg, "");
            const cents = parseDollars(amountInput.value);
            if (cents === null || cents <= 0) { setMsg(msg, "Enter an amount like 5000.00.", "error"); return; }
            try {
              const out = await api(base + "/apply", { method: "POST", body: { amount_cents: cents, term_months: Number(termSelect.value), purpose: purposeInput.value.trim(), payout_method: payoutSelect.value } });
              if (out.decision === "review") flash = "Business loan request " + out.loan.id + " was sent to staff for review.";
              else if (out.decision === "cheque_pending") flash = "Business loan " + out.loan.id + " is approved. The applying officer must print the loan cheque at an ATM with a printer, then deposit it here.";
              else flash = "Business loan " + out.loan.id + " is approved at " + out.apr_percent + " APR. " + out.monthly_payment + " each month from the Treasury Account.";
              flashKind = "ok";
              await refresh();
            } catch (e) { setMsg(msg, e.message, "error"); }
          },
        },
        el("div", { class: "row" },
          el("div", { class: "field grow" }, el("label", { text: "Amount (dollars)" }), amountInput),
          el("div", { class: "field grow" }, el("label", { text: "Term" }), termSelect)),
        el("div", { class: "field" }, el("label", { text: "Purpose" }), purposeInput),
        el("div", { class: "field" }, el("label", { text: "Payout" }), payoutSelect),
        el("div", { class: "row" },
          el("button", { class: "btn ghost", type: "button", text: "Get quote", onclick: showQuote }),
          el("button", { class: "btn gold", type: "submit", text: "Apply for business loan" })),
        quoteBox, msg);
        panel.append(el("div", { class: "biz-panel-block" },
          el("h3", { text: "Apply for a business loan" }),
          el("p", { class: "hint", text: "You apply as @" + ((profile && profile.member && profile.member.handle) || "you") + ". Your credit score sets the APR and the business debt limit." }),
          form));
      }
    } else {
      panel.append(el("p", { class: "hint", text: "Only a director or treasurer can apply for a business loan, make payments or withdraw a request. You can still see the corporation loans below." }));
    }

    panel.append(el("div", { class: "biz-panel-block" }, el("h3", { text: "Business loans" })));
    if (!data.loans.length) {
      panel.append(el("p", { class: "muted", text: "No business loan requests or loans yet." }));
      return;
    }
    for (const l of data.loans) {
      const item = el("div", { class: "card", style: "margin-bottom: 14px;" });
      const actionMsg = el("p", { class: "msg", role: "status" });
      item.append(el("h3", {}, l.id + " / " + l.product_name + " ", statusPill(l.status)));
      item.append(el("div", { class: "quickfacts" },
        quickfact(l.principal, "Approved amount"),
        quickfact(l.apr_percent, "APR / " + l.term_months + " months"),
        quickfact(l.monthly_payment, "Monthly payment")));
      if (l.status === "active" || l.status === "defaulted") {
        item.append(el("div", { class: "quickfacts" },
          quickfact(l.balance_left, "Balance left"),
          quickfact(l.next_due_date || "None", "Next due date"),
          quickfact(l.payoff, "Full payoff today"),
          quickfact(l.accrued_interest, "Accrued interest"),
          quickfact(l.fees, "Fees owed"),
          quickfact(String(l.on_time_payments), "On-time payments"),
          quickfact(String(l.missed_payments), "Missed payments"),
          quickfact(l.early_payoff_fee, "Early payoff fee")));
      }
      item.append(el("p", { class: "hint", text: "Purpose: " + l.purpose + ". Payout: " + l.payout_method_label + ". Applying officer: @" + (l.applying_handle || "unknown") + ". Opened " + formatDate(l.opened_at) + (l.staff_note ? ". Staff note: " + l.staff_note : "") + (l.plan_note ? ". Payment plan: " + l.plan_note : "") + (l.payments_paused_this_year ? ". Paused " + l.payments_paused_this_year + " month(s) in " + l.pause_year : "") + "." }));
      if (l.status === "active" && canBank && data.corporation.treasury.status === "open") {
        const payInput = el("input", { inputmode: "decimal", value: (l.payment_cents / 100).toFixed(2) });
        const payForm = el("form", {
          class: "row",
          style: "margin-top: 10px;",
          onsubmit: async (event) => {
            event.preventDefault();
            setMsg(actionMsg, "");
            const cents = parseDollars(payInput.value);
            if (cents === null || cents <= 0) { setMsg(actionMsg, "Enter an amount like 50.00.", "error"); return; }
            try {
              const out = await api(base + "/" + encodeURIComponent(l.id) + "/payments", { method: "POST", body: { from_account: data.corporation.treasury.id, amount_cents: cents, idempotency_key: newKey() } });
              flash = out.payoff ? "Business loan " + l.id + " is paid off in full." : "Business loan payment of " + out.amount + " received. Balance left " + out.loan.balance_left + ".";
              flashKind = "ok";
              await refresh();
            } catch (e) { setMsg(actionMsg, e.message, "error"); }
          },
        },
        el("div", { class: "field" }, el("label", { text: "Pay from Treasury Account (dollars)" }), payInput),
        el("button", { class: "btn small", type: "submit", text: "Make payment" }),
        el("button", {
          class: "btn ghost small", type: "button", text: "Pay off in full (" + l.payoff + ")",
          onclick: () => { payInput.value = (l.payoff_cents / 100).toFixed(2); payForm.requestSubmit(); },
        }));
        item.append(payForm, el("p", { class: "hint", text: "The payment comes from the corporation Treasury Account " + data.corporation.treasury.id + ". Extra payments are allowed and a full payoff is free." }));
      } else if (l.status === "active" && canBank) {
        item.append(el("p", { class: "hint", text: "The Treasury Account is not open, so the corporation cannot make a payment right now. Staff can open it after review." }));
      }
      if (l.status === "pending_review") {
        if (canBank) {
          item.append(el("div", { class: "row", style: "margin-top: 8px;" }, el("button", {
            class: "btn ghost small", type: "button", text: "Withdraw request",
            onclick: async () => {
              if (!window.confirm("Withdraw business loan request " + l.id + "?")) return;
              setMsg(actionMsg, "");
              try {
                await api(base + "/" + encodeURIComponent(l.id) + "/withdraw", { method: "POST", body: {} });
                flash = "Business loan request " + l.id + " was withdrawn.";
                flashKind = "ok";
                await refresh();
              } catch (e) { setMsg(actionMsg, e.message, "error"); }
            },
          })));
        } else {
          item.append(el("p", { class: "hint", text: "This request is with staff for review." }));
        }
      }
      if (l.status === "cheque_pending") {
        item.append(el("p", { class: "notice", text: "The applying officer must go to an ATM with a printer and choose Print loan cheque. The certified cheque is payable to " + data.corporation.name + ". Then deposit it here to the Treasury Account. Interest starts when the cheque is printed." }));
      }
      if (l.schedule.length) {
        const rows = el("tbody");
        for (const sc of l.schedule) {
          rows.append(el("tr", {},
            el("td", { text: sc.due_date }),
            el("td", { class: "num", text: sc.payment }),
            el("td", { class: "num", text: formatMoney(sc.principal_paid_cents) }),
            el("td", { class: "num", text: formatMoney(sc.interest_paid_cents) }),
            el("td", {}, statusPill(sc.status))));
        }
        item.append(el("details", { style: "margin-top: 10px;" }, el("summary", { text: "Payment schedule (" + l.term_months + " months)" }),
          el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Due date" }), el("th", { class: "num", text: "Payment" }), el("th", { class: "num", text: "Principal" }), el("th", { class: "num", text: "Interest" }), el("th", { text: "Status" }))), rows))));
      }
      item.append(actionMsg);
      panel.append(item);
    }
  }

  function paintOfficers(panel) {
    const isDirector = corp.your_role === "director";
    const rows = el("tbody");
    for (const officer of corp.officers) {
      const removeCell = el("td");
      if (isDirector) {
        removeCell.append(el("button", {
          class: "btn danger small", type: "button", text: "Remove",
          onclick: async () => {
            if (!window.confirm("Remove @" + officer.handle + " from the corporation?")) return;
            await work(
              () => api("/v1/corporations/" + encodeURIComponent(corp.id) + "/officers/" + encodeURIComponent(officer.member_id), { method: "DELETE" }),
              () => "@" + officer.handle + " removed.")();
          },
        }));
      }
      rows.append(el("tr", {}, el("td", { text: "@" + officer.handle }), el("td", {}, statusPill(officer.role)), el("td", { text: officer.title || "" }), removeCell));
    }
    panel.append(el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Officer" }), el("th", { text: "Role" }), el("th", { text: "Title" }), el("th", { text: "" }))), rows)));
    if (isDirector) {
      const officerHandle = el("input", { placeholder: "handle", autocomplete: "off" });
      const officerRole = el("select");
      for (const role of ["employee", "treasurer", "director"]) officerRole.append(el("option", { value: role, text: role }));
      const officerTitle = el("input", { placeholder: "Title (optional)", maxlength: "40" });
      const msg = el("p", { class: "msg" });
      panel.append(el("div", { class: "biz-panel-block" },
        el("h3", { text: "Add or change an officer" }),
        el("div", { class: "row" },
          el("div", { class: "field grow" }, el("label", { text: "Handle" }), officerHandle),
          el("div", { class: "field" }, el("label", { text: "Role" }), officerRole),
          el("div", { class: "field grow" }, el("label", { text: "Title" }), officerTitle),
          el("button", {
            class: "btn gold", type: "button", text: "Save officer",
            onclick: async (event) => {
              const button = event.currentTarget;
              setMsg(msg, "");
              if (!officerHandle.value.trim()) { setMsg(msg, "Enter the member handle.", "error"); return; }
              button.disabled = true;
              try {
                await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/officers", { method: "POST", body: { handle: officerHandle.value.trim(), role: officerRole.value, title: officerTitle.value.trim() } });
                flash = "Officer saved.";
                flashKind = "ok";
                await refresh();
              } catch (e) {
                setMsg(msg, e.message, "error");
                button.disabled = false;
              }
            },
          })),
        msg));
    }
  }

  function paintWorkspace(box) {
    if (!corp) return;
    const head = el("section", { class: "card biz-workspace" },
      el("div", { class: "biz-head" },
        el("div", {},
          el("p", { class: "eyebrow dark", text: corp.registration + " / " + (corp.sector_name || "General") }),
          el("h2", { class: "biz-title", text: corp.name }),
          el("p", { class: "muted small", text: "Your role: " + corp.your_role })),
        el("div", { class: "biz-treasury" },
          el("span", { class: "k", text: "Treasury account" }),
          el("span", { class: "v", text: corp.treasury.balance }),
          el("span", { class: "id", text: corp.treasury.id }))));
    const tabs = el("div", { class: "biz-tabs", role: "tablist" });
    for (const [key, label] of TABS) {
      tabs.append(el("button", {
        class: "biz-tab" + (tab === key ? " active" : ""), type: "button", role: "tab", "aria-selected": tab === key ? "true" : "false", text: label,
        onclick: () => { tab = key; flash = ""; paintFn(); },
      }));
    }
    const panel = el("div", { class: "biz-panel" });
    if (tab === "overview") paintOverview(panel);
    else if (tab === "analytics") paintAnalytics(panel);
    else if (tab === "treasury") paintTreasury(panel);
    else if (tab === "credit") paintCredit(panel);
    else if (tab === "loans") paintLoans(panel);
    else if (tab === "invoices") paintInvoices(panel);
    else if (tab === "payroll") paintPayroll(panel);
    else if (tab === "cards") paintCards(panel);
    else if (tab === "vending") paintVending(panel);
    else paintOfficers(panel);
    head.append(tabs, panel);
    box.append(head);
  }

  function paint() {
    const root = document.getElementById("sec-business");
    if (!root) return;
    clear(root);
    const totalTreasury = corpList.reduce((sum, c) => sum + c.treasury_balance_cents, 0);
    const openMine = myInvoices.filter((i) => i.status === "open").length;
    root.append(
      el("div", { class: "section-head" },
        el("p", { class: "eyebrow dark", text: "Business banking" }),
        el("h1", { text: "Your corporations" })),
      el("div", { class: "quickfacts" },
        quickfact(String(corpList.length), "Corporations"),
        quickfact(formatMoney(totalTreasury), "Total treasury balance"),
        quickfact(String(openMine), "Invoices to pay")));
    if (flash) root.append(el("p", { class: "msg " + flashKind + " biz-flash", text: flash }));

    const top = el("div", { class: "biz-top" });
    top.append(el("section", { class: "card" }, el("h2", { text: "Companies" }), el("div", { id: "corp-list" })));
    const sectorSelect = el("select", { id: "corp-sector", required: true });
    sectorSelect.append(el("option", { value: "", text: "Pick a business sector" }));
    for (const sector of sectors) sectorSelect.append(el("option", { value: sector.id, text: sector.name }));
    const form = el("form", { id: "corp-form", class: "stack" },
      el("div", { class: "field" }, el("label", { for: "corp-name", text: "Corporation name" }), el("input", { id: "corp-name", minlength: "2", maxlength: "60", placeholder: "Emerald Mining Guild", required: true })),
      el("div", { class: "field" }, el("label", { for: "corp-sector", text: "Business sector" }), sectorSelect),
      el("button", { class: "btn gold", type: "submit", text: "Register corporation" }),
      el("p", { class: "hint", text: "Pick the sector that fits the business. A corporation gets its own treasury account on the Business account type. You become its first director." }),
      el("p", { class: "msg", id: "corp-msg", role: "status" }));
    top.append(el("section", { class: "card" }, el("h2", { text: "Start a corporation" }), form));
    root.append(top);

    const workspaceBox = el("div");
    root.append(workspaceBox);

    const payCard = el("section", { class: "card", style: "margin-top: 20px;" },
      el("h2", { text: "Invoices to pay" }),
      el("p", { class: "hint", text: "Invoices that corporations sent to you. Pay from any open account, or download the invoice as a PDF." }),
      el("div", { class: "row" },
        el("div", { class: "field grow" }, el("label", { for: "pay-from", text: "Pay from" }), el("select", { id: "pay-from" }))),
      el("div", { id: "invoice-list" }),
      el("p", { class: "msg", id: "invoice-pay-msg", role: "status" }));
    root.append(payCard);

    paintCorpList(document.getElementById("corp-list"));
    paintMyInvoices(document.getElementById("invoice-list"));
    fillAccounts(document.getElementById("pay-from"), openAccounts(), true);
    paintWorkspace(workspaceBox);

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMsg(document.getElementById("corp-msg"), "");
      const name = document.getElementById("corp-name").value.trim();
      if (name.length < 2) { setMsg(document.getElementById("corp-msg"), "Enter a name of at least 2 characters.", "error"); return; }
      const sector = document.getElementById("corp-sector").value;
      if (!sector) { setMsg(document.getElementById("corp-msg"), "Pick a business sector.", "error"); return; }
      const button = event.currentTarget.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        const res = await api("/v1/corporations", { method: "POST", body: { name, sector } });
        currentCorpId = res.corporation.id;
        tab = "overview";
        flash = res.corporation.name + " is registered. Registration " + res.corporation.registration + ". Treasury " + res.corporation.treasury.id + ".";
        flashKind = "ok";
        await refresh();
      } catch (e) {
        setMsg(document.getElementById("corp-msg"), e.message, "error");
        button.disabled = false;
      }
    });
  }

  async function render(root) {
    paintFn = paint;
    clear(root);
    root.append(el("p", { class: "muted loading", text: "Loading business banking..." }));
    await loadBase();
    await loadCorp();
    paint();
  }

  return { render };
})();
