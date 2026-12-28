window.EUCBusiness = (function () {
  const { api, el, clear, formatMoney, formatDate, parseDollars, setMsg, newKey, kindLabel, statusPill } = EUC;
  const charts = EUC.charts;

  const TABS = [
    ["overview", "Overview"],
    ["treasury", "Money"],
    ["invoices", "Invoices"],
    ["payroll", "Payroll"],
    ["cards", "Cards"],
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
      return;
    }
    const ov = await api("/v1/corporations/" + encodeURIComponent(currentCorpId) + "/overview");
    corp = ov.corporation;
    overview = ov;
    const treasuryId = corp.treasury.id;
    const [invRes, stRes, histRes, vendRes] = await Promise.all([
      api("/v1/corporations/" + encodeURIComponent(currentCorpId) + "/invoices"),
      api("/v1/accounts/" + encodeURIComponent(treasuryId) + "/statements"),
      api("/v1/accounts/" + encodeURIComponent(treasuryId) + "/history?limit=25"),
      api("/v1/corporations/" + encodeURIComponent(currentCorpId) + "/vending"),
    ]);
    invoices = invRes.invoices;
    treasuryStatements = stRes.statements;
    treasuryHistory = histRes.entries;
    vendingData = vendRes;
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
    const exportRow = el("div", { class: "row biz-export" },
      el("a", { class: "btn ghost small", href: "/v1/accounts/" + encodeURIComponent(corp.treasury.id) + "/history.csv", text: "Download all activity (CSV)" }));
    const stBox = el("div");
    if (!treasuryStatements.length) stBox.append(el("p", { class: "muted", text: "No monthly statements yet. Statements are made on day 1 of each month." }));
    else {
      const rows = el("tbody");
      for (const s of treasuryStatements) {
        rows.append(el("tr", {},
          el("td", { text: s.period_start + " to " + s.period_end }),
          el("td", { class: "num", text: s.opening }),
          el("td", { class: "num", text: s.closing }),
          el("td", { class: "num", text: s.movement }),
          el("td", {}, el("a", { href: "/v1/statements/" + encodeURIComponent(s.id) + ".pdf", text: "PDF" }), " / ", el("a", { href: "/v1/statements/" + encodeURIComponent(s.id) + ".csv", text: "CSV" }))));
      }
      stBox.append(el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Dates" }), el("th", { class: "num", text: "Opening" }), el("th", { class: "num", text: "Closing" }), el("th", { class: "num", text: "Change" }), el("th", { text: "Files" }))), rows)));
    }
    panel.append(el("div", { class: "biz-panel-block" }, el("h3", { text: "Statements and exports" }), exportRow, stBox));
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

  function paintCards(panel) {
    const canBank = corp.your_role === "director" || corp.your_role === "treasurer";
    if (!corp.cards.length) panel.append(el("p", { class: "muted", text: "No company cards yet." }));
    else {
      const rows = el("tbody");
      for (const card of corp.cards) {
        const actions = el("td", { class: "biz-actions" });
        if (canBank && (card.status === "active" || card.status === "frozen")) {
          actions.append(el("button", {
            class: "btn ghost small", type: "button", text: card.status === "frozen" ? "Unfreeze" : "Freeze",
            onclick: work(
              () => api("/v1/cards/" + encodeURIComponent(card.id) + "/freeze", { method: "POST", body: { frozen: card.status !== "frozen" } }),
              () => "Card ending " + card.last4 + (card.status === "frozen" ? " unfrozen." : " frozen.")),
          }));
          actions.append(el("button", {
            class: "btn danger small", type: "button", text: "Cancel",
            onclick: async () => {
              if (!window.confirm("Cancel this company card?")) return;
              await work(
                () => api("/v1/cards/" + encodeURIComponent(card.id) + "/cancel", { method: "POST", body: {} }),
                () => "Card ending " + card.last4 + " cancelled.")();
            },
          }));
        }
        rows.append(el("tr", {},
          el("td", { text: (card.label || "Company card") + " / ends " + card.last4 + " / expires " + card.expiry }),
          el("td", { text: card.holder_handle ? "@" + card.holder_handle : "" }),
          el("td", {}, statusPill(card.status)),
          actions));
      }
      panel.append(el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Card" }), el("th", { text: "Holder" }), el("th", { text: "Status" }), el("th", { text: "" }))), rows)));
    }
    if (canBank) {
      const cardHandle = el("input", { placeholder: "holder handle", autocomplete: "off" });
      const cardLabel = el("input", { placeholder: "Card name", maxlength: "40" });
      const cardPin = el("input", { inputmode: "numeric", maxlength: "4", placeholder: "4-digit PIN", autocomplete: "off" });
      const cardLimit = el("input", { inputmode: "decimal", placeholder: "Daily limit (optional)" });
      const msg = el("p", { class: "msg" });
      panel.append(el("div", { class: "biz-panel-block" },
        el("h3", { text: "Issue a company card" }),
        el("div", { class: "row" },
          el("div", { class: "field grow" }, el("label", { text: "Holder handle" }), cardHandle),
          el("div", { class: "field grow" }, el("label", { text: "Name" }), cardLabel),
          el("div", { class: "field biz-narrow" }, el("label", { text: "PIN" }), cardPin),
          el("div", { class: "field" }, el("label", { text: "Limit a day (dollars)" }), cardLimit),
          el("button", {
            class: "btn gold", type: "button", text: "Issue card",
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
                flash = "Company card issued ending " + res.card.last4 + ". Number: " + res.card.number + ", CVV " + res.card.cvv + ". Keep these details safe.";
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
    else if (tab === "treasury") paintTreasury(panel);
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
