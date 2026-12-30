(function () {
  const { api, el, clear, formatMoney, parseDollars, formatDate, setMsg, newKey, kindLabel, formatPercent, statusPill } = EUC;

  const SECTIONS = ["accounts", "transfers", "cards", "credit", "deposits", "loans", "archive", "business", "cheques", "statements", "helpdesk", "settings"];
  const PERSONAL_TYPES = ["freedom", "freedom_plus", "century"];
  const ARCHIVED_LOAN_STATUSES = ["paid", "withdrawn", "declined"];
  const CARD_KIND_NAMES = { debit: "Emerald Card", credit: "Credit Card Classic", credit_plus: "Credit Card Plus" };
  const CARD_COLORS = { debit: "green", credit: "blue", credit_plus: "gold" };

  let profile = null;
  let rates = null;
  let totpEnroll = null;
  let totpNotice = "";
  let cardsNotice = "";
  let depositNotice = "";
  let loanNotice = "";
  let creditNotice = "";
  const pollers = [];
  const cardTimers = [];

  function clearCardTimers() {
    for (const t of cardTimers.splice(0)) {
      if (t.type === "interval") clearInterval(t.id);
      else clearTimeout(t.id);
    }
  }

  const byId = (id) => document.getElementById(id);

  function showError(text) {
    const node = byId("error");
    node.textContent = text || "";
    node.classList.toggle("hidden", !text);
    byId("loading").classList.add("hidden");
  }

  async function loadProfile() {
    profile = await api("/v1/me");
    byId("who").textContent = "@" + profile.member.handle;
    byId("side-name").textContent = "@" + profile.member.handle;
    byId("side-type").textContent = profile.tier ? profile.tier.name : "Member";
    return profile;
  }

  function openAccounts() {
    return profile.accounts.filter((a) => a.status === "open");
  }

  function accountLabel(account) {
    return account.name + " / " + account.id + " (" + account.balance + ")";
  }

  function fillAccountSelect(select, accounts, selected) {
    clear(select);
    for (const account of accounts) select.append(el("option", { value: account.id, text: accountLabel(account) }));
    if (selected && accounts.some((a) => a.id === selected)) select.value = selected;
  }

  function receiptLink(entryId, label) {
    if (!entryId) return null;
    return el("a", { class: "btn ghost small", href: "/v1/entries/" + encodeURIComponent(entryId) + "/receipt.pdf", text: label || "Download receipt (PDF)" });
  }

  function card(kindClass, ...children) {
    const isCard = ["card"].includes(kindClass);
    return el("section", { class: isCard ? "card" : kindClass }, ...children);
  }

  async function renderAccounts(root) {
    clear(root);
    const [typesRes, statsRes, reqRes, notifRes] = await Promise.all([
      api("/v1/account-types"),
      api("/v1/public/stats"),
      api("/v1/account-type/requests"),
      api("/v1/notifications?limit=6"),
    ]);
    await loadProfile();
    rates = statsRes.stats.rates;
    const tier = profile.tier;
    const types = typesRes.account_types;
    const personal = types.filter((t) => PERSONAL_TYPES.includes(t.id));

    root.append(
      el("div", { class: "section-head" },
        el("p", { class: "eyebrow dark", text: "Account type: " + (tier ? tier.name : "Member") }),
        el("h1", { text: "Welcome, @" + profile.member.handle })),
      el("p", { class: "quickfacts" },
        el("span", {}, el("strong", { text: String(profile.member.credit_score) }), "Credit score"),
        tier ? el("span", {}, el("strong", { text: formatMoney(tier.monthly_fee_cents) }), "Monthly checking fee") : null,
        tier ? el("span", {}, el("strong", { text: formatPercent(tier.savings_apr_bps) }), "Savings APR") : null,
        tier ? el("span", {}, el("strong", { text: formatPercent(tier.checking_apr_bps) }), "Checking APR") : null));

    const grid = el("div", { class: "accounts" });
    for (const account of profile.accounts) {
      grid.append(el("div", { class: "account" },
        el("div", { class: "name" }, el("span", { text: account.kind === "savings" ? "Savings" : "Checking" }), account.status !== "open" ? statusPill(account.status) : null),
        el("div", { class: "balance", text: account.balance }),
        el("div", { class: "id", text: account.name + " / " + account.id })));
    }
    root.append(el("section", { class: "card" },
      el("h2", { text: "Accounts" }),
      grid,
      !profile.accounts.some((a) => a.kind === "savings")
        ? el("div", { class: "row", style: "margin-top: 14px; align-items: center;" },
            el("button", {
              class: "btn small", type: "button", text: "Open savings account",
              onclick: async (event) => {
                event.currentTarget.disabled = true;
                try {
                  await api("/v1/accounts/savings", { method: "POST", body: {} });
                  await show();
                } catch (e) {
                  showError(e.message);
                }
              },
            }),
            el("span", { class: "hint", text: tier && tier.savings_monthly_fee_cents > 0 ? "Monthly savings fee: " + formatMoney(tier.savings_monthly_fee_cents) + ". Interest is paid every day." : "No monthly savings fee on your account type. Interest is paid every day." }))
        : null));

    const insightSelect = el("select");
    fillAccountSelect(insightSelect, profile.accounts);
    const insightGrid = el("div", { class: "chart-grid" });
    const insightLinks = el("div", { class: "row", style: "margin-top: 12px;" });
    async function loadInsights() {
      const accountId = insightSelect.value;
      clear(insightGrid);
      clear(insightLinks);
      if (!accountId || !window.EUCCharts) return;
      insightGrid.append(el("p", { class: "muted loading", text: "Building charts..." }));
      try {
        const [ins, hist, game] = await Promise.all([
          api("/v1/accounts/" + encodeURIComponent(accountId) + "/insights"),
          api("/v1/accounts/" + encodeURIComponent(accountId) + "/history?limit=60"),
          api("/v1/accounts/" + encodeURIComponent(accountId) + "/game-activity"),
        ]);
        clear(insightGrid);
        const points = [...hist.entries].reverse().map((e) => ({
          label: new Date(e.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
          value: e.balance_after_cents,
        }));
        insightGrid.append(
          el("div", { class: "chart-card chart-wide" },
            el("h3", { text: "Balance trend" }),
            el("p", { class: "hint", text: points.length ? "Last " + points.length + " entries." : "No entries yet." }),
            EUC.charts.line({ points, label: "Balance trend" })),
          el("div", { class: "chart-card" },
            el("h3", { text: "Money in and out" }),
            el("p", { class: "hint", text: "Last 6 months." }),
            EUC.charts.bars({
              groups: ins.months.map((m) => ({ label: m.label, values: [m.in_cents, m.out_cents] })),
              series: [{ name: "Money in", color: "#0f6742" }, { name: "Money out", color: "#c9a54e" }],
              label: "Money in and out",
            })),
          el("div", { class: "chart-card" },
            el("h3", { text: "Where your money went" }),
            el("p", { class: "hint", text: "Money out, last 180 days." }),
            EUC.charts.donut({
              slices: EUC.charts.topSlices(ins.categories),
              centerLabel: "Money out",
              centerValue: formatMoney(ins.totals.out_cents),
            })),
          el("div", { class: "chart-card chart-wide" },
            el("h3", { text: "In-game activity" }),
            el("p", { class: "hint", text: "ATM withdrawals, card payments and Emerald bills, last 180 days. Total " + game.totals.value + " in " + game.totals.count + " entries." }),
            EUC.charts.bars({
              groups: game.months.map((m) => ({ label: m.label, values: [m.in_cents, m.out_cents] })),
              series: [{ name: "Money in", color: "#0f6742" }, { name: "Money out", color: "#c9a54e" }],
              label: "In-game activity",
            }),
            (() => {
              const list = el("div", { class: "entry-list", style: "margin-top: 10px;" });
              if (!game.recent.length) list.append(el("p", { class: "muted small", text: "No in-game activity yet." }));
              for (const item of game.recent.slice(0, 5)) {
                list.append(el("div", { class: "history-row" },
                  el("div", { class: "what" }, item.label + " " + item.amount + (item.memo ? " - " + item.memo : "")),
                  el("div", { class: "meta", text: formatDate(item.created_at) }),
                  el("div", { class: "row", style: "margin-top: 6px;" }, receiptLink(item.id, "Receipt PDF"))));
              }
              return list;
            })()));
        insightLinks.append(el("a", { class: "btn ghost small", href: "/v1/accounts/" + encodeURIComponent(accountId) + "/history.csv", text: "Download activity (CSV)" }));
      } catch (e) {
        clear(insightGrid);
        insightGrid.append(el("p", { class: "msg error", text: e.message }));
      }
    }
    insightSelect.addEventListener("change", loadInsights);
    root.append(el("section", { class: "card", style: "margin-top: 20px;" },
      el("h2", { text: "Account insights" }),
      el("div", { class: "field biz-narrow", style: "margin-bottom: 14px;" }, el("label", { text: "Account" }), insightSelect),
      insightGrid,
      insightLinks));
    if (window.EUCCharts) loadInsights();

    const typeRows = el("tbody");
    for (const t of personal) {
      typeRows.append(el("tr", {},
        el("td", {}, t.name, t.id === (tier && tier.id) ? el("span", { class: "pill", text: "current", style: "margin-left: 6px;" }) : null),
        el("td", { class: "num", text: formatMoney(t.monthly_fee_cents) }),
        el("td", { class: "num", text: formatPercent(t.checking_apr_bps) }),
        el("td", { class: "num", text: formatPercent(t.savings_apr_bps) }),
        el("td", { class: "num", text: t.savings_monthly_fee_cents > 0 ? formatMoney(t.savings_monthly_fee_cents) : "Free" })));
    }
    const pendingRequest = reqRes.requests.find((r) => r.status === "pending");
    const typeSelect = el("select");
    for (const t of personal) {
      if (t.id === (tier && tier.id)) continue;
      typeSelect.append(el("option", { value: t.id, text: t.name }));
    }
    const typeMsg = el("p", { class: "msg" });
    const requestForm = pendingRequest
      ? el("p", { class: "muted small", text: "You have a pending request for " + (pendingRequest.type_name || pendingRequest.requested_type_id) + ". Staff will answer it soon." })
      : el("form", {
          class: "row",
          onsubmit: async (event) => {
            event.preventDefault();
            setMsg(typeMsg, "");
            try {
              await api("/v1/account-type/requests", { method: "POST", body: { type_id: typeSelect.value } });
              await renderAccounts(root);
              return;
            } catch (e) {
              setMsg(typeMsg, e.message, "error");
            }
          },
        },
        el("div", { class: "field grow" }, el("label", { text: "New account type" }), typeSelect),
        el("button", { class: "btn small", type: "submit", text: "Request change" }));

    const requestList = el("div", { class: "entry-list" });
    for (const r of reqRes.requests) {
      const row = el("div", { class: "history-row" },
        el("div", { class: "what" }, "Request: " + (r.type_name || r.requested_type_id), statusPill(r.status)),
        el("div", { class: "meta", text: formatDate(r.created_at) + (r.staff_note ? " / Staff note: " + r.staff_note : "") }));
      if (r.status === "pending") {
        row.append(el("div", { class: "row", style: "margin-top: 6px;" }, el("button", {
          class: "btn ghost small", type: "button", text: "Withdraw request",
          onclick: async () => {
            try { await api("/v1/account-type/requests/" + encodeURIComponent(r.id) + "/withdraw", { method: "POST", body: {} }); await renderAccounts(root); } catch (e) { setMsg(typeMsg, e.message, "error"); }
          },
        })));
      }
      requestList.append(row);
    }

    root.append(el("section", { class: "card", style: "margin-top: 20px;" },
      el("h2", { text: "Account types" }),
      el("div", { class: "table-wrap" },
        el("table", {},
          el("thead", {}, el("tr", {}, el("th", { text: "Account type" }), el("th", { class: "num", text: "Monthly fee" }), el("th", { class: "num", text: "Checking APR" }), el("th", { class: "num", text: "Savings APR" }), el("th", { class: "num", text: "Savings monthly fee" }))),
          typeRows)),
      el("p", { class: "hint", style: "margin-top: 10px;", text: "Interest is paid into your accounts every day. Monthly fees come from your checking account on day 1 of each month." }),
      el("div", { style: "margin-top: 14px;" }, requestForm, typeMsg, requestList)));

    const notifBox = el("div");
    if (!notifRes.notifications.length) notifBox.append(el("p", { class: "muted small", text: "No notifications yet." }));
    for (const item of notifRes.notifications) {
      notifBox.append(el("div", { class: "history-row" },
        el("div", { class: "what" }, item.title, item.read_at ? null : el("span", { class: "pill warn", text: "new", style: "margin-left: 6px;" })),
        el("div", { class: "meta", text: item.body + " / " + formatDate(item.created_at) })));
    }
    root.append(el("section", { class: "card", style: "margin-top: 20px;" },
      el("h2", { text: "Notifications" }),
      notifBox,
      el("div", { class: "row", style: "margin-top: 10px;" },
        el("button", {
          class: "btn ghost small", type: "button", text: "Mark all as read",
          onclick: async () => { try { await api("/v1/notifications/read-all", { method: "POST", body: {} }); await renderAccounts(root); } catch (e) { showError(e.message); } },
        }))));

    const feedBox = el("div", { class: "entry-list" });
    const feedEmpty = el("p", { class: "muted small", text: "No live activity yet. Card payments, transfers and ATM actions show here as they happen." });
    feedBox.append(feedEmpty);
    const feedState = { cursor: null, busy: false };
    async function pollFeed() {
      if (feedState.busy || document.visibilityState === "hidden" || !document.body.contains(feedBox)) return;
      feedState.busy = true;
      try {
        const res = await api("/v1/events?since=" + (feedState.cursor === null ? 0 : feedState.cursor));
        feedState.cursor = res.cursor;
        for (const ev of res.events) {
          if (feedEmpty.parentNode) feedEmpty.remove();
          feedBox.prepend(el("div", { class: "history-row" },
            el("div", { class: "what" }, ev.title, ev.source === "game" ? el("span", { class: "pill", text: "in game", style: "margin-left: 6px;" }) : null),
            el("div", { class: "meta", text: (ev.body ? ev.body + " / " : "") + formatDate(ev.created_at) })));
        }
        while (feedBox.children.length > 20) feedBox.removeChild(feedBox.lastChild);
      } catch (e) { /* keep trying later */ }
      feedState.busy = false;
    }
    pollFeed();
    pollers.push(setInterval(pollFeed, 10000));
    root.append(el("section", { class: "card", style: "margin-top: 20px;" },
      el("h2", { text: "Live activity" }),
      el("p", { class: "hint", text: "The same feed as the game computers. Updates on its own while this page is open." }),
      feedBox));
  }

  async function renderTransfers() {
    const root = byId("transfer-tool");
    clear(root);
    await loadProfile();
    const accounts = openAccounts();
    const wiz = { step: 1, from: accounts[0] ? accounts[0].id : "", mode: "own", ownTo: "", handle: "", accountNo: "", amountText: "", memo: "", result: null, idem: null };

    const steps = ["From", "To", "Amount", "Review"];
    const box = el("section", { class: "card" });
    const msg = el("p", { class: "msg" });
    root.append(box);

    function destinationLabel() {
      if (wiz.mode === "own") {
        const target = profile.accounts.find((a) => a.id === wiz.ownTo);
        return target ? target.name + " / " + target.id : "My own account";
      }
      if (wiz.mode === "handle") return "@" + wiz.handle.replace(/^@/, "");
      return wiz.accountNo.toUpperCase();
    }

    function paint() {
      clear(box);
      if (!accounts.length) {
        box.append(el("h2", { text: "Transfer wizard" }), el("p", { class: "muted", text: "No open account can send money." }));
        return;
      }
      const bar = el("ol", { class: "wiz-steps" });
      steps.forEach((name, index) => {
        const n = index + 1;
        bar.append(el("li", { class: wiz.step === n ? "active" : wiz.step > n ? "done" : "", text: n + ". " + name }));
      });
      box.append(el("h2", { text: "Transfer wizard" }), bar);

      if (wiz.result) {
        const res = wiz.result;
        box.append(
          el("p", { class: "msg ok", text: "Sent " + formatMoney(res.amount_cents) + " to " + wiz.toLabel + "." + (res.fee_cents > 0 ? " Fee: " + formatMoney(res.fee_cents) + "." : "") + (res.replayed ? " This was a repeated request, so it was not sent twice." : "") }),
          el("p", { class: "small muted", text: "Transaction " + res.tx_id + ". Balance after transfer: " + formatMoney(res.from_balance_cents) + "." }),
          el("div", { class: "row" }, receiptLink(res.from_entry_id), el("button", { class: "btn small", type: "button", text: "Make another transfer", onclick: () => { wiz.result = null; wiz.step = 1; wiz.amountText = ""; wiz.memo = ""; wiz.idem = null; paint(); } })));
        return;
      }

      if (wiz.step === 1) {
        const select = el("select");
        fillAccountSelect(select, accounts, wiz.from);
        select.addEventListener("change", () => { wiz.from = select.value; });
        box.append(
          el("p", { class: "small muted", text: "Step 1 of 4. Pick the account that sends the money." }),
          el("div", { class: "field" }, el("label", { text: "From account" }), select),
          el("div", { class: "row", style: "margin-top: 14px;" }, el("button", { class: "btn gold", type: "button", text: "Next", onclick: () => { wiz.from = select.value; wiz.step = 2; paint(); } })));
      } else if (wiz.step === 2) {
        const modeOptions = [["own", "My own account"], ["handle", "Member handle"], ["account", "Account number"]];
        const modeBox = el("div", { class: "wiz-modes" });
        for (const [value, label] of modeOptions) {
          const radio = el("input", { type: "radio", name: "dest-mode", value, checked: wiz.mode === value ? true : null });
          radio.addEventListener("change", () => { wiz.mode = value; paint(); });
          modeBox.append(el("label", { class: "wiz-radio" }, radio, " " + label));
        }
        let destField;
        if (wiz.mode === "own") {
          const select = el("select");
          fillAccountSelect(select, accounts.filter((a) => a.id !== wiz.from), wiz.ownTo);
          select.addEventListener("change", () => { wiz.ownTo = select.value; });
          destField = el("div", { class: "field" }, el("label", { text: "To my account" }), select);
        } else if (wiz.mode === "handle") {
          const input = el("input", { value: wiz.handle, placeholder: "handle", autocomplete: "off" });
          input.addEventListener("input", () => { wiz.handle = input.value; });
          destField = el("div", { class: "field" }, el("label", { text: "Member handle" }), input, el("span", { class: "hint", text: "The member's checking account gets the money." }));
        } else {
          const input = el("input", { value: wiz.accountNo, placeholder: "ACC-123456", autocomplete: "off" });
          input.addEventListener("input", () => { wiz.accountNo = input.value; });
          destField = el("div", { class: "field" }, el("label", { text: "Account number" }), input);
        }
        box.append(
          el("p", { class: "small muted", text: "Step 2 of 4. Pick where the money goes." }),
          modeBox, destField,
          el("div", { class: "row", style: "margin-top: 14px;" },
            el("button", { class: "btn ghost", type: "button", text: "Back", onclick: () => { wiz.step = 1; paint(); } }),
            el("button", {
              class: "btn gold", type: "button", text: "Next",
              onclick: async () => {
                setMsg(msg, "");
                if (wiz.mode === "own") {
                  const own = profile.accounts.filter((a) => a.id !== wiz.from);
                  if (!own.length) { setMsg(msg, "You have no other account to send to.", "error"); return; }
                  if (!wiz.ownTo) wiz.ownTo = own[0].id;
                  if (wiz.ownTo === wiz.from) { setMsg(msg, "Pick a different account.", "error"); return; }
                } else if (wiz.mode === "handle") {
                  if (!wiz.handle.trim()) { setMsg(msg, "Enter a member handle.", "error"); return; }
                } else if (!/^ACC-\d{6}$/i.test(wiz.accountNo.trim())) {
                  setMsg(msg, "Enter an account number like ACC-123456.", "error"); return;
                }
                wiz.step = 3; paint();
              },
            })),
          msg);
      } else if (wiz.step === 3) {
        const amountInput = el("input", { value: wiz.amountText, inputmode: "decimal", placeholder: "25.00", autocomplete: "off" });
        const memoInput = el("input", { value: wiz.memo, maxlength: "140", placeholder: "Optional" });
        amountInput.addEventListener("input", () => { wiz.amountText = amountInput.value; });
        memoInput.addEventListener("input", () => { wiz.memo = memoInput.value; });
        const next = () => {
          setMsg(msg, "");
          const cents = parseDollars(amountInput.value);
          if (cents === null || cents <= 0) { setMsg(msg, "Enter an amount like 25.00.", "error"); return; }
          wiz.amountText = amountInput.value;
          wiz.amountCents = cents;
          wiz.idem = newKey();
          wiz.step = 4; paint();
        };
        box.append(
          el("p", { class: "small muted", text: "Step 3 of 4. Enter the amount and a memo." }),
          el("div", { class: "field" }, el("label", { text: "Amount (dollars)" }), amountInput),
          el("div", { class: "field", style: "margin-top: 10px;" }, el("label", { text: "Memo (optional)" }), memoInput),
          el("div", { class: "row", style: "margin-top: 14px;" },
            el("button", { class: "btn ghost", type: "button", text: "Back", onclick: () => { wiz.step = 2; paint(); } }),
            el("button", { class: "btn gold", type: "button", text: "Review", onclick: next })),
          msg);
      } else if (wiz.step === 4) {
        const fromAccount = profile.accounts.find((a) => a.id === wiz.from);
        box.append(
          el("p", { class: "small muted", text: "Step 4 of 4. Check the details, then send." }),
          el("div", { class: "notice" },
            el("div", {}, el("strong", { text: "From: " }), fromAccount ? accountLabel(fromAccount) : wiz.from),
            el("div", {}, el("strong", { text: "To: " }), destinationLabel()),
            el("div", {}, el("strong", { text: "Amount: " }), formatMoney(wiz.amountCents)),
            el("div", {}, el("strong", { text: "Memo: " }), wiz.memo || "None")),
          el("div", { class: "row", style: "margin-top: 14px;" },
            el("button", { class: "btn ghost", type: "button", text: "Back", onclick: () => { wiz.step = 3; paint(); } }),
            el("button", {
              class: "btn gold", type: "button", text: "Confirm and send",
              onclick: async (event) => {
                const button = event.currentTarget;
                button.disabled = true;
                setMsg(msg, "");
                const body = { from_account: wiz.from, amount_cents: wiz.amountCents, idempotency_key: wiz.idem };
                if (wiz.memo.trim()) body.memo = wiz.memo.trim();
                if (wiz.mode === "handle") body.to_handle = wiz.handle.trim().replace(/^@/, "");
                else body.to_account = wiz.mode === "own" ? wiz.ownTo : wiz.accountNo.trim().toUpperCase();
                try {
                  const res = await api("/v1/transfers", { method: "POST", body });
                  wiz.toLabel = destinationLabel();
                  wiz.result = res;
                  await loadProfile();
                  paint();
                } catch (e) {
                  setMsg(msg, e.message, "error");
                  button.disabled = false;
                }
              },
            })),
          msg);
      }
    }

    paint();

    const recurringRes = await api("/v1/recurring");
    const recList = el("div", { class: "entry-list" });
    if (!recurringRes.recurring.length) recList.append(el("p", { class: "muted small", text: "No recurring payments." }));
    for (const r of recurringRes.recurring) {
      const from = profile.accounts.find((a) => a.id === r.from_account_id);
      const row = el("div", { class: "history-row" },
        el("div", { class: "what" }, formatMoney(r.amount_cents) + " every " + intervalLabel(r.interval_sec) + (r.memo ? " - " + r.memo : "")),
        el("div", { class: "meta", text: (from ? from.name : r.from_account_id) + " / " + r.remaining + " left / next " + formatDate(r.next_run_at) + (r.active ? "" : " / stopped") }));
      if (r.active) {
        row.append(el("div", { class: "row", style: "margin-top: 6px;" }, el("button", {
          class: "btn ghost small", type: "button", text: "Stop",
          onclick: async () => { try { await api("/v1/recurring/" + encodeURIComponent(r.id) + "/cancel", { method: "POST", body: {} }); await renderTransfers(); } catch (e) { showError(e.message); } },
        })));
      }
      recList.append(row);
    }

    const fromSelect = el("select");
    fillAccountSelect(fromSelect, accounts, wiz.from);
    const toInput = el("input", { placeholder: "handle" });
    const amountInput = el("input", { inputmode: "decimal", placeholder: "25.00" });
    const intervalSelect = el("select", {}, el("option", { value: "3600", text: "Every hour" }), el("option", { value: "86400", text: "Every day" }), el("option", { value: "604800", text: "Every week" }));
    const timesInput = el("input", { inputmode: "numeric", value: "4" });
    const memoInput = el("input", { maxlength: "140", placeholder: "Optional" });
    const recMsg = el("p", { class: "msg" });
    const recForm = el("form", {
      class: "stack",
      onsubmit: async (event) => {
        event.preventDefault();
        setMsg(recMsg, "");
        const cents = parseDollars(amountInput.value);
        const remaining = Number(timesInput.value);
        if (!toInput.value.trim()) { setMsg(recMsg, "Enter a member handle.", "error"); return; }
        if (cents === null || cents <= 0) { setMsg(recMsg, "Enter an amount like 25.00.", "error"); return; }
        if (!Number.isInteger(remaining) || remaining < 1 || remaining > 100) { setMsg(recMsg, "Enter how many times, from 1 to 100.", "error"); return; }
        const body = { from_account: fromSelect.value, to_handle: toInput.value.trim().replace(/^@/, ""), amount_cents: cents, interval_sec: Number(intervalSelect.value), remaining };
        if (memoInput.value.trim()) body.memo = memoInput.value.trim();
        try {
          await api("/v1/recurring", { method: "POST", body });
          await renderTransfers();
        } catch (e) {
          setMsg(recMsg, e.message, "error");
        }
      },
    },
    el("div", { class: "row" },
      el("div", { class: "field grow" }, el("label", { text: "From" }), fromSelect),
      el("div", { class: "field grow" }, el("label", { text: "To handle" }), toInput)),
    el("div", { class: "row" },
      el("div", { class: "field grow" }, el("label", { text: "Amount (dollars)" }), amountInput),
      el("div", { class: "field grow" }, el("label", { text: "How often" }), intervalSelect),
      el("div", { class: "field grow" }, el("label", { text: "How many times" }), timesInput)),
    el("div", { class: "field" }, el("label", { text: "Memo (optional)" }), memoInput),
    el("button", { class: "btn small", type: "submit", text: "Create recurring payment" }),
    recMsg);

    root.append(el("section", { class: "card", style: "margin-top: 20px;" },
      el("h2", { text: "Recurring payments" }),
      el("p", { class: "hint", text: "Send the same amount to a member again and again." }),
      recList,
      el("div", { class: "notice", style: "margin-top: 14px;" }, el("h3", { text: "New recurring payment" }), recForm)));
  }

  function intervalLabel(sec) {
    if (sec === 3600) return "hour";
    if (sec === 86400) return "day";
    if (sec === 604800) return "week";
    return sec + " seconds";
  }

  async function renderCards(root) {
    clear(root);
    clearCardTimers();
    const [cardsRes, creditRes] = await Promise.all([api("/v1/cards"), api("/v1/credit")]);
    await loadProfile();
    const accounts = openAccounts();

    root.append(
      el("div", { class: "section-head" }, el("h1", { text: "Cards" })),
      el("p", { class: "muted", text: "Cards are floppy disks. Green disks are Emerald Cards (debit), blue disks are Credit Card Classic and gold disks are Credit Card Plus. Write a disk at the Card Desk." }),
      el("div", { class: "noticebar", text: "A $15 card fee comes from your checking account every time a card is made or replaced. Credit Card Plus replacement is free. Debit and credit card sign-in at the ATM needs a disk and the card PIN." }));

    if (cardsNotice) {
      const n = el("p", { class: "msg ok", text: cardsNotice });
      root.append(n);
      cardsNotice = "";
    }

    const debitMsg = el("p", { class: "msg" });
    const creditMsg = el("p", { class: "msg" });
    const forms = el("div", { class: "grid-2-forms" });

    if (accounts.length) {
      const accSelect = el("select");
      fillAccountSelect(accSelect, accounts, accounts[0].id);
      const pin = el("input", { inputmode: "numeric", maxlength: "4", placeholder: "4-digit PIN", autocomplete: "off" });
      const label = el("input", { maxlength: "40", placeholder: "Everyday", autocomplete: "off" });
      forms.append(el("section", { class: "card" },
        el("h2", { text: "New Emerald Card (debit)" }),
        el("form", {
          class: "stack",
          onsubmit: async (event) => {
            event.preventDefault();
            setMsg(debitMsg, "");
            try {
              const res = await api("/v1/cards", { method: "POST", body: { account_id: accSelect.value, pin: pin.value.trim(), label: label.value.trim() || "Emerald Card" } });
              cardsNotice = "New Emerald Card " + res.card.number + " (expires " + res.card.expiry + ", CVV " + res.card.cvv + ") is active. Keep these details safe.";
              await renderCards(root);
            } catch (e) {
              setMsg(debitMsg, e.message, "error");
            }
          },
        },
        el("div", { class: "field" }, el("label", { text: "From checking account" }), accSelect),
        el("div", { class: "field" }, el("label", { text: "Card PIN (4 digits)" }), pin),
        el("div", { class: "field" }, el("label", { text: "Label" }), label),
        el("p", { class: "hint", text: "The $15 card fee comes from this checking account." }),
        el("button", { class: "btn gold", type: "submit", text: "Make Emerald Card" }),
        debitMsg)));
    }

    if (creditRes.accounts.length) {
      const caSelect = el("select");
      for (const c of creditRes.accounts) {
        if (c.status !== "active") continue;
        caSelect.append(el("option", { value: c.id, text: c.product_name + " / balance " + c.balance + " / limit " + c.credit_limit }));
      }
      const pin = el("input", { inputmode: "numeric", maxlength: "4", placeholder: "4-digit PIN", autocomplete: "off" });
      const label = el("input", { maxlength: "40", placeholder: "Credit card", autocomplete: "off" });
      forms.append(el("section", { class: "card" },
        el("h2", { text: "New credit card" }),
        el("form", {
          class: "stack",
          onsubmit: async (event) => {
            event.preventDefault();
            setMsg(creditMsg, "");
            try {
              const res = await api("/v1/credit/cards", { method: "POST", body: { credit_account_id: caSelect.value, pin: pin.value.trim(), label: label.value.trim() || "Credit card" } });
              cardsNotice = "New " + CARD_KIND_NAMES[res.card.kind] + " " + res.card.number + " (expires " + res.card.expiry + ", CVV " + res.card.cvv + ") is active. Keep these details safe.";
              await renderCards(root);
            } catch (e) {
              setMsg(creditMsg, e.message, "error");
            }
          },
        },
        el("div", { class: "field" }, el("label", { text: "Credit account" }), caSelect),
        el("div", { class: "field" }, el("label", { text: "Card PIN (4 digits)" }), pin),
        el("div", { class: "field" }, el("label", { text: "Label" }), label),
        el("p", { class: "hint", text: "Credit Card Classic is a blue disk. Credit Card Plus is a gold disk. The $15 card fee comes from your checking account." }),
        el("button", { class: "btn gold", type: "submit", text: "Make credit card" }),
        creditMsg)));
    }
    root.append(forms);

    const listBox = el("div", { class: "stack", style: "margin-top: 20px;" });
    const liveCards = cardsRes.cards.filter((c) => c.status !== "cancelled");
    if (!liveCards.length) listBox.append(el("section", { class: "card" }, el("p", { class: "muted", text: "No cards yet. Cancelled cards are in the Archive." })));
    for (const c of liveCards) {
      const color = CARD_COLORS[c.kind] || "green";
      const box = el("div", { class: "card-item " + color });
      const masked = "•••• •••• •••• " + c.last4;
      const numLine = el("div", { class: "num", text: masked });
      const expirySpan = el("span", { text: "Expires " + c.expiry });
      const hideNote = el("span", { class: "hide-note" });
      const diskHolder = el("div");
      const txHolder = el("div");
      const actions = el("div", { class: "actions" });
      let limitsBox = null;
      let expressBox = null;

      if (c.status !== "cancelled") {
        let revealed = false;
        let hideAt = 0;
        const hide = () => {
          if (!revealed) return;
          revealed = false;
          hideAt = 0;
          numLine.textContent = masked;
          numLine.classList.remove("full");
          expirySpan.textContent = "Expires " + c.expiry;
          hideNote.textContent = "";
          showButton.textContent = "Show details";
        };
        const countdown = () => {
          if (!revealed) return;
          const left = Math.max(0, Math.ceil((hideAt - Date.now()) / 1000));
          hideNote.textContent = "Hides in " + Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
          if (left <= 0) hide();
        };
        const showButton = el("button", {
          class: "btn ghost small", type: "button", text: "Show details",
          onclick: async () => {
            if (revealed) { hide(); return; }
            try {
              const res = await api("/v1/cards/" + encodeURIComponent(c.id));
              revealed = true;
              numLine.textContent = res.card.number;
              numLine.classList.add("full");
              expirySpan.textContent = "Expires " + res.card.expiry + " / CVV " + res.card.cvv;
              showButton.textContent = "Hide details";
              hideAt = Date.now() + 120000;
              countdown();
              cardTimers.push({ type: "timeout", id: setTimeout(hide, 120000) });
              cardTimers.push({ type: "interval", id: setInterval(countdown, 1000) });
            } catch (e) { showError(e.message); }
          },
        });
        actions.append(showButton);
        actions.append(el("button", {
          class: "btn ghost small", type: "button", text: "Activity",
          onclick: async () => {
            if (txHolder.childNodes.length) { clear(txHolder); return; }
            try {
              const res = await api("/v1/cards/" + encodeURIComponent(c.id) + "/transactions");
              clear(txHolder);
              const boxEl = el("div", { class: "card-details tx-list" }, el("h3", { text: "Recent card activity" }));
              if (!res.transactions.length) boxEl.append(el("p", { class: "hint", text: "No card payments yet." }));
              for (const t of res.transactions) {
                boxEl.append(el("div", { class: "history-row" },
                  el("div", { class: "what", text: kindLabel(t.kind) + (t.memo ? " / " + t.memo : "") }),
                  el("div", { class: "amount", text: t.amount }),
                  el("div", { class: "meta", text: formatDate(t.created_at) + " / " + t.tx_id })));
              }
              txHolder.append(boxEl);
            } catch (e) { showError(e.message); }
          },
        }));
        actions.append(el("button", {
          class: "btn ghost small", type: "button", text: c.status === "frozen" ? "Unfreeze" : "Freeze",
          onclick: async () => {
            try { await api("/v1/cards/" + encodeURIComponent(c.id) + "/freeze", { method: "POST", body: { frozen: c.status !== "frozen" } }); await renderCards(root); } catch (e) { showError(e.message); }
          },
        }));
        actions.append(el("button", {
          class: "btn ghost small", type: "button", text: "Change PIN",
          onclick: async () => {
            const oldPin = window.prompt("Current card PIN (4 digits):");
            if (oldPin === null) return;
            const newPin = window.prompt("New card PIN (4 digits):");
            if (newPin === null) return;
            try { await api("/v1/cards/" + encodeURIComponent(c.id) + "/pin", { method: "POST", body: { old_pin: oldPin.trim(), new_pin: newPin.trim() } }); cardsNotice = "Card PIN changed."; await renderCards(root); } catch (e) { showError(e.message); }
          },
        }));
        actions.append(el("button", {
          class: "btn ghost small", type: "button", text: "Replace card",
          onclick: async () => {
            const newPin = window.prompt("New card PIN for the replacement card (4 digits):");
            if (newPin === null) return;
            try {
              const res = await api("/v1/cards/" + encodeURIComponent(c.id) + "/replace", { method: "POST", body: { pin: newPin.trim() } });
              cardsNotice = "Replacement " + CARD_KIND_NAMES[res.card.kind] + " " + res.card.number + " (expires " + res.card.expiry + ", CVV " + res.card.cvv + ") is active. Write a new disk for it." + (c.kind === "credit_plus" ? " No replacement fee for Credit Card Plus." : " The $15 fee came from your checking account.");
              await renderCards(root);
            } catch (e) { showError(e.message); }
          },
        }));
        actions.append(el("button", {
          class: "btn ghost small", type: "button", text: "Write disk",
          onclick: () => {
            clear(diskHolder);
            diskHolder.append(diskHelp(c));
          },
        }));
        if (c.pin_locked) {
          actions.append(el("button", {
            class: "btn gold small", type: "button", text: "Unlock card",
            onclick: async () => {
              const pin = window.prompt("Card PIN (4 digits):");
              if (pin === null) return;
              const password = window.prompt("Your account password:");
              if (password === null) return;
              try { await api("/v1/cards/" + encodeURIComponent(c.id) + "/unlock", { method: "POST", body: { pin: pin.trim(), password } }); cardsNotice = "Card unlocked. Wrong PIN tries were reset."; await renderCards(root); } catch (e) { showError(e.message); }
            },
          }));
        }
        actions.append(el("button", {
          class: "btn danger small", type: "button", text: "Cancel card",
          onclick: async () => {
            if (!window.confirm("Cancel this card? The disk will stop working.")) return;
            try { await api("/v1/cards/" + encodeURIComponent(c.id) + "/cancel", { method: "POST", body: {} }); cardsNotice = "Card cancelled."; await renderCards(root); } catch (e) { showError(e.message); }
          },
        }));
        const isDebit = c.kind === "debit";
        if (isDebit) {
          const toSlider = (cents) => {
            if (!cents || cents <= 0) return 0;
            const step = Math.round(Number(cents) / 10000) * 100;
            return Math.max(100, Math.min(5000, step));
          };
          const spendInput = el("input", { type: "range", min: "0", max: "5000", step: "100", value: String(toSlider(c.daily_limit_cents)), "aria-label": "Card spending limit" });
          const atmInput = el("input", { type: "range", min: "0", max: "5000", step: "100", value: String(toSlider(c.atm_daily_limit_cents)), "aria-label": "ATM withdrawal limit" });
          const spendLabel = el("span", { class: "limit-value" });
          const atmLabel = el("span", { class: "limit-value" });
          const syncLabels = () => {
            spendLabel.textContent = Number(spendInput.value) === 0 ? "Account type default" : "Up to " + formatMoney(Number(spendInput.value) * 100) + " a day";
            atmLabel.textContent = Number(atmInput.value) === 0 ? "Account type default" : "Up to " + formatMoney(Number(atmInput.value) * 100) + " a day";
          };
          spendInput.addEventListener("input", syncLabels);
          spendInput.addEventListener("change", syncLabels);
          atmInput.addEventListener("input", syncLabels);
          atmInput.addEventListener("change", syncLabels);
          syncLabels();
          const limMsg = el("p", { class: "msg" });
          limitsBox = el("div", { class: "card-limits" },
            el("h3", { text: "Daily limits for this card" }),
            el("p", { class: "hint", text: "Choose 0 for the account type default, or set a limit in steps of $100 up to $5,000." }),
            el("div", { class: "field" }, el("label", { text: "Card spending limit a day" }), el("div", { class: "row" }, spendInput, spendLabel)),
            el("div", { class: "field" }, el("label", { text: "ATM withdrawal limit a day" }), el("div", { class: "row" }, atmInput, atmLabel)),
            el("button", {
              class: "btn ghost small", type: "button", text: "Save limits",
              onclick: async () => {
                setMsg(limMsg, "");
                try {
                  await api("/v1/cards/" + encodeURIComponent(c.id) + "/limits", { method: "POST", body: { daily_limit_cents: Number(spendInput.value) * 100, atm_daily_limit_cents: Number(atmInput.value) * 100 } });
                  cardsNotice = "Card limits saved.";
                  await renderCards(root);
                } catch (e) { setMsg(limMsg, e.message, "error"); }
              },
            }),
            limMsg);
        }
        const exMsg = el("p", { class: "msg" });
        const exState = c.express_pay_enabled ? "On. " + c.express_pay_remaining + " of " + c.express_pay_max_consecutive + " payments left in a row." : "Off.";
        expressBox = el("div", { class: "card-limits" },
          el("h3", { text: "ExpressPay" }),
          el("p", { class: "hint", text: "Pay up to " + formatMoney(c.express_pay_max_cents) + " at shops without a PIN, up to " + c.express_pay_max_consecutive + " payments in a row. The next payment then needs the PIN. " + exState }),
          el("button", {
            class: "btn ghost small", type: "button", text: c.express_pay_enabled ? "Turn off ExpressPay" : "Turn on ExpressPay",
            onclick: async () => {
              setMsg(exMsg, "");
              try {
                await api("/v1/cards/" + encodeURIComponent(c.id) + "/express", { method: "POST", body: { enabled: !c.express_pay_enabled } });
                cardsNotice = !c.express_pay_enabled ? "ExpressPay turned on for card ending " + c.last4 + "." : "ExpressPay turned off for card ending " + c.last4 + ".";
                await renderCards(root);
              } catch (e) { setMsg(exMsg, e.message, "error"); }
            },
          }),
          exMsg);
      }

      const rows = [
        el("div", { class: "meta" }, el("span", { text: CARD_KIND_NAMES[c.kind] + " - " + (c.label || "") }), statusPill(c.pin_locked && c.status === "active" ? "locked" : c.status)),
        numLine,
        el("div", { class: "meta" }, expirySpan, hideNote, el("span", { text: c.id })),
        c.disk_written_at ? el("div", { class: "meta" }, el("span", { text: "Disk written: " + (c.disk_written_by === "carddesk" ? "Card Desk" : c.disk_written_by === "mint" ? "Cheque desk" : "Online banking") + (c.disk_written_label ? " (" + c.disk_written_label + ")" : "") + " / " + formatDate(c.disk_written_at) })) : null,
        limitsBox, expressBox, actions, txHolder, diskHolder,
      ].filter(Boolean);
      box.append(...rows);
      listBox.append(box);
    }
    root.append(listBox);
  }

  function diskHelp(c) {
    const color = c.kind === "debit" ? "green" : c.kind === "credit" ? "blue" : "gold";
    return el("div", { class: "disk-box" },
      el("h3", { text: "Write a " + color + " disk at the Card Desk" }),
      el("p", { class: "small", text: "Take a " + color + " floppy disk and this " + CARD_KIND_NAMES[c.kind] + " to a Card Desk. Sign in, put the disk in the drive and pick this card. The Card Desk writes the disk in one step. The old disk for this card stops working." }));
  }

  async function renderCredit(root) {
    clear(root);
    const [creditRes, statsRes, typesRes] = await Promise.all([api("/v1/credit"), api("/v1/public/stats"), api("/v1/account-types")]);
    await loadProfile();
    rates = statsRes.stats.rates;
    const accounts = openAccounts();
    const eligiblePlus = ["freedom_plus", "century"].includes(profile.member.tier_id);
    const cashLineMax = profile.member.tier_id === "century" ? (rates.credit_plus_century_max_cents || 10000000) : rates.credit_plus_max_cents;

    root.append(
      el("div", { class: "section-head" }, el("h1", { text: "Credit Cards" })),
      el("p", { class: "muted", text: "Apply for a credit card and get your credit at once. No staff approval is needed. Your card limit is your credit limit." }),
      ...(creditNotice ? [el("p", { class: "msg ok", text: creditNotice })] : []),
      el("p", { class: "quickfacts" },
        el("span", {}, el("strong", { text: String(creditRes.credit_score ?? profile.member.credit_score) }), "Credit score"),
        el("span", {}, el("strong", { text: formatPercent(rates.credit_apr_bps) }), "Purchase and cash advance APR"),
        el("span", {}, el("strong", { text: formatMoney(rates.cash_advance_min_fee_cents) }), "Minimum cash advance fee (" + formatPercent(rates.cash_advance_fee_bps) + ")")));

    const accBox = el("div", { class: "stack" });
    const pendingLimitByAccount = new Map();
    for (const r of creditRes.limit_requests || []) if (r.status === "pending") pendingLimitByAccount.set(r.credit_account_id, r);
    const liveCredit = creditRes.accounts.filter((a) => a.status !== "closed");
    if (!liveCredit.length) accBox.append(el("p", { class: "muted", text: "No credit card yet. Open one below." }));
    for (const a of liveCredit) {
      const payMsg = el("p", { class: "msg" });
      const payResult = el("div", { class: "row" });
      const section = el("section", { class: "card" },
        el("h2", {}, a.product_name + " ", statusPill(a.status)),
        el("div", { class: "quickfacts" },
          el("span", {}, el("strong", { text: a.credit_limit }), "Credit limit"),
          el("span", {}, el("strong", { text: a.balance }), "Balance"),
          el("span", {}, el("strong", { text: a.available }), "Available"),
          el("span", {}, el("strong", { text: formatPercent(a.apr_bps) }), "APR"),
          el("span", {}, el("strong", { text: "Day " + a.statement_day }), "Statement day")),
        a.product === "credit_plus"
          ? el("p", { class: "hint", text: "Credit Card Plus costs " + formatMoney(rates.credit_plus_fee_cents) + " each month from your checking account on day 1. Credit Card Plus limits go up to " + formatMoney(rates.credit_plus_max_cents) + ", and up to " + formatMoney(rates.credit_plus_century_max_cents || 10000000) + " for Century Checking. Cash advances from the ATM have no daily limit and replacement cards are free." })
          : el("p", { class: "hint", text: "Credit Card Classic has a limit up to " + formatMoney(rates.credit_card_max_cents) + ". A late payment adds " + formatMoney(rates.credit_late_fee_cents) + " to your balance." }));
      const usedPct = a.credit_limit_cents > 0 ? Math.max(0, Math.min(100, Math.round((a.balance_cents / a.credit_limit_cents) * 100))) : 0;
      section.append(el("div", { class: "meter", title: usedPct + "% of the credit limit is in use" },
        el("div", { class: "meter-fill" + (usedPct >= 80 ? " high" : ""), style: "width: " + usedPct + "%" }),
        el("span", { class: "meter-label", text: usedPct + "% of your credit limit is in use" })));
      if (a.status === "active" && pendingLimitByAccount.has(a.id)) {
        const pending = pendingLimitByAccount.get(a.id);
        section.append(el("div", { class: "limit-request", style: "margin-top: 12px;" },
          el("p", { class: "hint", text: "Limit request pending with staff: you asked for " + pending.requested_limit + ". Your current account and limit of " + a.credit_limit + " stay active while staff review it." })));
      } else if (a.status === "active") {
        const limitCap = a.product === "credit_plus" ? cashLineMax : rates.credit_card_max_cents;
        const limitMsg = el("p", { class: "msg" });
        const newLimitInput = el("input", { inputmode: "decimal", placeholder: ((a.credit_limit_cents + 100000) / 100).toFixed(2), style: "max-width: 160px;" });
        section.append(el("details", { class: "limit-request", style: "margin-top: 12px;" },
          el("summary", { text: "Request a higher credit limit" }),
          el("form", {
            class: "row",
            style: "margin-top: 8px;",
            onsubmit: async (event) => {
              event.preventDefault();
              setMsg(limitMsg, "");
              const cents = parseDollars(newLimitInput.value);
              if (cents === null || cents <= 0) { setMsg(limitMsg, "Enter the new limit you want, like 2000.00.", "error"); return; }
              if (cents <= a.credit_limit_cents) { setMsg(limitMsg, "Enter a limit higher than your current limit of " + a.credit_limit + ".", "error"); return; }
              if (limitCap && cents > limitCap) { setMsg(limitMsg, "The most this card can have is " + formatMoney(limitCap) + ".", "error"); return; }
              try {
                const res = await api("/v1/credit/limit", { method: "POST", body: { credit_account_id: a.id, requested_limit_cents: cents } });
                if (res.decision === "approved") creditNotice = res.credit.product_name + " now has a limit of " + res.credit.credit_limit + ". The new account replaces the old account. Your balance and active cards moved to it.";
                else creditNotice = "Your request for a limit of " + formatMoney(cents) + " is with staff for review. Your current account and limit stay active until staff decide.";
                await renderCredit(root);
              } catch (e) { setMsg(limitMsg, e.message, "error"); }
            },
          },
          el("div", { class: "field grow" }, el("label", { text: "New credit limit (dollars)" }), newLimitInput),
          el("button", { class: "btn small", type: "submit", text: "Request higher limit" })),
          el("p", { class: "hint", text: "The new limit must be higher than " + a.credit_limit + " and up to " + formatMoney(limitCap) + ". We check your credit score and payment history at once. If you qualify, the new credit account replaces your current one and your balance and active cards move to it. If not, staff review the request and your current account stays active." }),
          limitMsg));
      }
      if (a.status === "active" && a.balance_cents > 0 && accounts.length) {
        const fromSelect = el("select");
        fillAccountSelect(fromSelect, accounts, accounts[0].id);
        const amountInput = el("input", { inputmode: "decimal", value: (a.balance_cents / 100).toFixed(2), style: "max-width: 140px;" });
        section.append(el("form", {
          class: "row",
          style: "margin-top: 12px;",
          onsubmit: async (event) => {
            event.preventDefault();
            setMsg(payMsg, "");
            clear(payResult);
            const cents = parseDollars(amountInput.value);
            if (cents === null || cents <= 0) { setMsg(payMsg, "Enter an amount like 25.00.", "error"); return; }
            try {
              const res = await api("/v1/credit/pay", { method: "POST", body: { credit_account_id: a.id, from_account: fromSelect.value, amount_cents: cents, idempotency_key: newKey() } });
              await loadProfile();
              setMsg(payMsg, "Payment sent. New credit balance: " + res.credit.balance + ".", "ok");
              payResult.append(receiptLink(res.from_entry_id));
              if (res.credit.balance_cents === 0) setTimeout(() => renderCredit(root), 900);
            } catch (e) {
              setMsg(payMsg, e.message, "error");
            }
          },
        },
        el("div", { class: "field grow" }, el("label", { text: "Pay from" }), fromSelect),
        el("div", { class: "field" }, el("label", { text: "Amount (dollars)" }), amountInput),
        el("button", { class: "btn small", type: "submit", text: "Pay credit card" })));
      }
      section.append(payMsg, payResult);
      accBox.append(section);
    }
    root.append(accBox);

    const applyMsg = el("p", { class: "msg" });
    const productSelect = el("select", {},
      el("option", { value: "credit", text: "Credit Card Classic (blue disk, up to " + formatMoney(rates.credit_card_max_cents) + ")" }),
      el("option", { value: "credit_plus", text: "Credit Card Plus (gold disk, up to " + formatMoney(cashLineMax) + " for your account type)", disabled: eligiblePlus ? null : true }));
    const limitInput = el("input", { inputmode: "decimal", placeholder: "1000.00" });
    const applyForm = el("form", {
      class: "stack",
      onsubmit: async (event) => {
        event.preventDefault();
        setMsg(applyMsg, "");
        const cents = parseDollars(limitInput.value);
        if (cents === null || cents <= 0) { setMsg(applyMsg, "Enter the credit limit you want, like 1000.00.", "error"); return; }
        try {
          const res = await api("/v1/credit/apply", { method: "POST", body: { product: productSelect.value, requested_limit_cents: cents } });
          creditNotice = res.credit.product_name + " is open with a limit of " + res.credit.credit_limit + ". Make a card on the Cards page and write a disk at the Card Desk.";
          await renderCredit(root);
        } catch (e) {
          setMsg(applyMsg, e.message, "error");
        }
      },
    },
    el("div", { class: "field" }, el("label", { text: "Card" }), productSelect),
    el("div", { class: "field" }, el("label", { text: "Credit limit (dollars)" }), limitInput),
    el("p", { class: "hint", text: eligiblePlus ? "Credit Card Plus costs " + formatMoney(rates.credit_plus_fee_cents) + " each month from your checking account. Your Credit Card Plus limit can be up to " + formatMoney(cashLineMax) + ". You can hold both Credit Card Classic and Credit Card Plus." : "Credit Card Plus is open to Freedom Plus and Century Checking members only. You can still open Credit Card Classic." }),
    el("button", { class: "btn gold", type: "submit", text: "Open credit card" }),
    applyMsg);
    root.append(el("section", { class: "card", style: "margin-top: 20px;" }, el("h2", { text: "Open a credit card" }), applyForm));

    const stTable = el("div", { class: "table-wrap" });
    if (!creditRes.statements.length) stTable.append(el("p", { class: "muted small", text: "No credit statements yet." }));
    else {
      const rows = el("tbody");
      for (const s of creditRes.statements) {
        const owner = creditRes.accounts.find((a) => a.id === s.credit_account_id);
        rows.append(el("tr", {},
          el("td", { text: owner ? owner.product_name : s.credit_account_id }),
          el("td", { text: s.period_start + " to " + s.period_end }),
          el("td", { class: "num", text: s.statement_balance }),
          el("td", { class: "num", text: s.minimum_due }),
          el("td", { text: String(s.due_at).slice(0, 10) }),
          el("td", {}, statusPill(s.status))));
      }
      stTable.append(el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Account" }), el("th", { text: "Period" }), el("th", { class: "num", text: "Balance" }), el("th", { class: "num", text: "Minimum due" }), el("th", { text: "Due" }), el("th", { text: "Status" }))), rows));
    }
    root.append(el("section", { class: "card", style: "margin-top: 20px;" }, el("h2", { text: "Credit card statements" }), stTable));
    creditNotice = "";
  }

  async function renderCheques(root) {
    clear(root);
    const [chequesRes] = await Promise.all([api("/v1/cheques")]);
    await loadProfile();
    const accounts = openAccounts();

    const kindText = (c) => c.kind === "personal" ? "Personal cheque: anyone can deposit it" : c.payee_corporation_id ? "Certified cheque: a director or treasurer can deposit it to the corporation Treasury Account" : "Certified cheque: only @" + (c.payee_handle || "the payee") + " can deposit it";
    root.append(
      el("div", { class: "section-head" }, el("h1", { text: "Cheques" })),
      el("p", { class: "muted", text: "Cheques are paper items. Write a personal or certified cheque at an ATM that has a printer, or ask staff at the cheque desk. A personal cheque can be deposited by anyone. A certified cheque can only be deposited by the member it is made out to, and its money is held by the Union when it is written. Use this page to deposit a cheque or to cancel one you wrote." }));

    const receivedBox = el("div", { class: "entry-list" });
    if (!chequesRes.received.length) receivedBox.append(el("p", { class: "muted small", text: "No cheques to deposit." }));
    for (const c of chequesRes.received) {
      const row = el("div", { class: "history-row" },
        el("div", { class: "what" }, c.amount + " from @" + (c.issuer_handle || "unknown") + " " + (c.kind === "personal" ? "(personal)" : "(certified)"), statusPill(c.status)),
        el("div", { class: "meta", text: "Cheque " + c.id + " / " + kindText(c) + " / series " + c.series + (c.memo ? " / " + c.memo : "") + " / " + formatDate(c.issued_at) }));
      if (c.status === "outstanding" && c.payee_corporation_id) {
        row.append(el("p", { class: "hint", text: "Deposit this cheque to the corporation Treasury Account in Business > Loans." }));
      } else if (c.status === "outstanding" && accounts.length) {
        const accSelect = el("select");
        fillAccountSelect(accSelect, accounts, accounts[0].id);
        const msg = el("p", { class: "msg" });
        row.append(el("div", { class: "row", style: "margin-top: 6px;" },
          el("div", { class: "field grow" }, accSelect),
          el("button", {
            class: "btn small", type: "button", text: "Deposit cheque",
            onclick: async () => {
              setMsg(msg, "");
              try { await api("/v1/cheques/" + encodeURIComponent(c.id) + "/deposit", { method: "POST", body: { account_id: accSelect.value } }); await renderCheques(root); } catch (e) { setMsg(msg, e.message, "error"); }
            },
          })), msg);
      }
      receivedBox.append(row);
    }

    const issuedBox = el("div", { class: "entry-list" });
    if (!chequesRes.issued.length) issuedBox.append(el("p", { class: "muted small", text: "No cheques written." }));
    for (const c of chequesRes.issued) {
      const row = el("div", { class: "history-row" },
        el("div", { class: "what" }, c.amount + (c.kind === "personal" ? " to anyone (personal)" : c.payee_corporation_id ? " to a corporation Treasury Account (certified)" : " to @" + (c.payee_handle || "unknown") + " (certified)"), statusPill(c.status)),
        el("div", { class: "meta", text: "Cheque " + c.id + " / series " + c.series + (c.memo ? " / " + c.memo : "") + " / " + formatDate(c.issued_at) }));
      if (c.status === "outstanding" || c.status === "expired") {
        row.append(el("div", { class: "row", style: "margin-top: 6px;" }, el("button", {
          class: "btn danger small", type: "button", text: c.kind === "personal" ? "Cancel cheque" : "Cancel and refund cheque",
          onclick: async () => { try { await api("/v1/cheques/" + encodeURIComponent(c.id) + "/cancel", { method: "POST", body: {} }); await renderCheques(root); } catch (e) { showError(e.message); } },
        })));
      }
      issuedBox.append(row);
    }

    root.append(
      el("section", { class: "card" }, el("h2", { text: "Cheques received" }), receivedBox),
      el("section", { class: "card", style: "margin-top: 20px;" }, el("h2", { text: "Cheques written" }), issuedBox));
  }

  async function renderStatements(root) {
    clear(root);
    await loadProfile();
    root.append(el("div", { class: "section-head" }, el("h1", { text: "Statements" })), el("p", { class: "muted", text: "Download monthly statements and single operation receipts as PDF files." }));
    const select = el("select", { style: "max-width: 360px;" });
    fillAccountSelect(select, profile.accounts);
    const listBox = el("div");
    const histBox = el("div");

    async function load() {
      const accountId = select.value;
      clear(listBox);
      clear(histBox);
      if (!accountId) return;
      try {
        const [stRes, histRes] = await Promise.all([
          api("/v1/accounts/" + encodeURIComponent(accountId) + "/statements"),
          api("/v1/accounts/" + encodeURIComponent(accountId) + "/history?limit=50"),
        ]);
        if (!stRes.statements.length) listBox.append(el("p", { class: "muted small", text: "No statements yet. Statements are made on day 1 of each month." }));
        else {
          const rows = el("tbody");
          for (const s of stRes.statements) {
            rows.append(el("tr", {},
              el("td", { text: s.period_start.slice(0, 7) }),
              el("td", { text: (s.kind === "custom" ? (s.title || "Custom") : "Monthly") }),
              el("td", { text: s.period_start + " to " + s.period_end }),
              el("td", { class: "num", text: s.opening }),
              el("td", { class: "num", text: s.closing }),
              el("td", { class: "num", text: s.movement }),
              el("td", {}, el("a", { href: "/v1/statements/" + encodeURIComponent(s.id) + ".pdf", text: "PDF" }), " / ", el("a", { href: "/v1/statements/" + encodeURIComponent(s.id) + ".csv", text: "CSV" }))));
          }
          listBox.append(el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Kind" }), el("th", { text: "Dates" }), el("th", { class: "num", text: "Opening" }), el("th", { class: "num", text: "Closing" }), el("th", { class: "num", text: "Change" }), el("th", { text: "Files" }))), rows)));
        }
        if (!histRes.entries.length) histBox.append(el("p", { class: "muted small", text: "No activity yet." }));
        else {
          const rows = el("tbody");
          for (const entry of histRes.entries) {
            const positive = entry.amount_cents >= 0;
            rows.append(el("tr", {},
              el("td", { text: formatDate(entry.created_at) }),
              el("td", { text: kindLabel(entry.kind) + (entry.memo ? " - " + entry.memo : "") }),
              el("td", { class: "num " + (positive ? "pos" : "neg"), text: (positive ? "+" : "") + entry.amount }),
              el("td", { class: "num", text: entry.balance_after }),
              el("td", {}, el("a", { href: "/v1/entries/" + encodeURIComponent(entry.id) + "/receipt.pdf", text: "Receipt PDF" }))));
          }
          histBox.append(el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Date" }), el("th", { text: "Type" }), el("th", { class: "num", text: "Amount" }), el("th", { class: "num", text: "Balance after" }), el("th", { text: "Receipt" }))), rows)));
        }
        histBox.append(el("div", { class: "row", style: "margin-top: 10px;" },
          el("a", { class: "btn ghost small", href: "/v1/accounts/" + encodeURIComponent(accountId) + "/history.csv", text: "Download activity (CSV)" })));
      } catch (e) {
        listBox.append(el("p", { class: "msg error", text: e.message }));
      }
    }

    select.addEventListener("change", load);
    const today = new Date().toISOString().slice(0, 10);
    const monthStart = today.slice(0, 8) + "01";
    const startInput = el("input", { type: "date", value: monthStart, max: today });
    const endInput = el("input", { type: "date", value: today, max: today });
    const titleInput = el("input", { maxlength: "80", placeholder: "Label (optional), e.g. Tax or rent records" });
    const genMsg = el("p", { class: "msg", role: "status" });
    const genForm = el("form", {
      class: "stack",
      onsubmit: async (event) => {
        event.preventDefault();
        setMsg(genMsg, "");
        const accountId = select.value;
        if (!accountId) { setMsg(genMsg, "Pick an account.", "error"); return; }
        if (!startInput.value || !endInput.value) { setMsg(genMsg, "Pick a start date and an end date.", "error"); return; }
        try {
          const out = await api("/v1/accounts/" + encodeURIComponent(accountId) + "/statements", { method: "POST", body: { start_date: startInput.value, end_date: endInput.value, title: titleInput.value.trim() } });
          await load();
          clear(genMsg);
          genMsg.className = "msg ok";
          genMsg.append("Statement " + out.statement.id + " made for " + out.statement.period_start + " to " + out.statement.period_end + ". ", el("a", { href: "/v1/statements/" + encodeURIComponent(out.statement.id) + ".pdf", text: "PDF" }), " / ", el("a", { href: "/v1/statements/" + encodeURIComponent(out.statement.id) + ".csv", text: "CSV" }));
        } catch (e) { setMsg(genMsg, e.message, "error"); }
      },
    },
    el("div", { class: "row" },
      el("div", { class: "field grow" }, el("label", { text: "From date" }), startInput),
      el("div", { class: "field grow" }, el("label", { text: "To date" }), endInput),
      el("div", { class: "field grow" }, el("label", { text: "Label" }), titleInput),
      el("button", { class: "btn gold", type: "submit", text: "Generate statement" })),
    genMsg);
    root.append(
      el("div", { class: "field", style: "margin-bottom: 14px;" }, el("label", { text: "Account" }), select),
      el("section", { class: "card" }, el("h2", { text: "Make a statement now" }), el("p", { class: "hint", text: "Pick any date range up to 10 years and make a statement at once. You can save and download it as a PDF or CSV file." }), genForm),
      el("section", { class: "card", style: "margin-top: 20px;" }, el("h2", { text: "Monthly and custom statements" }), listBox),
      el("section", { class: "card", style: "margin-top: 20px;" }, el("h2", { text: "Account activity" }), histBox));
    await load();
  }

  const FAQ = [
    ["My debit disk does not sign in at the ATM", "Use the green Emerald Card disk and the card PIN. If the disk was replaced, the old disk stops working. Write a new disk at the Card Desk."],
    ["How do I get cash from my credit card?", "Put the blue Credit Card Classic disk or the gold Credit Card Plus disk in the ATM and enter the PIN. Credit cards only offer Cash advance. A 5% fee applies, minimum $10, and interest starts that day. The ATM printer pays out the cash as paper bills."],
    ["How much does a card cost?", "Each new or replaced card costs $15 from your checking account. Credit Card Plus replacement is free. There is a $15 fee when a credit card payment is late."],
    ["What is Credit Card Plus?", "Credit Card Plus is a gold-disk credit card for Freedom Plus and Century Checking members. The limit is up to $50,000, and up to $100,000 for Century Checking. It costs $29.99 a month from your checking account, has no daily cash advance limit, free card replacement and priority HelpDesk. Businesses can open Credit Card Business and Credit Card Business Plus in Business banking."],
    ["How do I change my account type?", "Open Accounts and send a request under Account types. Staff will approve or decline it. Your checking and savings accounts are renamed with the new type."],
    ["Where are cheques and deposits?", "Cheques are paper items in game. Write a personal or certified cheque at an ATM that has a printer, or ask staff at the cheque desk. A personal cheque can be deposited by anyone. A certified cheque can only be deposited by its payee. Deposit a cheque or cancel one you wrote on the Cheques page, or deposit it at an ATM."],
    ["How do I get a receipt or statement?", "Open Statements. Every monthly statement has a PDF and CSV file. You can also make a statement for any date range at any time. Every account entry has a receipt PDF."],
  ];

  async function renderHelpdesk(root) {
    clear(root);
    const [ticketsRes] = await Promise.all([api("/v1/support/tickets")]);
    await loadProfile();

    root.append(el("div", { class: "section-head" }, el("h1", { text: "HelpDesk" })), el("p", { class: "muted", text: "Read the answers below or send us a message. Staff answer your tickets in the staff console. Credit Card Plus members get priority." }));

    const faq = el("div", { class: "faq" });
    for (const [q, a] of FAQ) faq.append(el("details", {}, el("summary", { text: q }), el("p", { text: a })));
    root.append(el("section", { class: "card" }, el("h2", { text: "Frequently asked questions" }), faq));

    const newMsg = el("p", { class: "msg" });
    const subjectInput = el("input", { maxlength: "120", placeholder: "Short subject" });
    const categorySelect = el("select", {}, el("option", { value: "general", text: "General" }), el("option", { value: "accounts", text: "Accounts" }), el("option", { value: "cards", text: "Cards" }), el("option", { value: "credit", text: "Credit" }), el("option", { value: "payments", text: "Payments" }), el("option", { value: "cheques", text: "Cheques" }), el("option", { value: "technical", text: "Technical" }));
    const messageInput = el("textarea", { maxlength: "4000", placeholder: "How can we help?" });
    const newForm = el("form", {
      class: "stack",
      onsubmit: async (event) => {
        event.preventDefault();
        setMsg(newMsg, "");
        try {
          await api("/v1/support/tickets", { method: "POST", body: { subject: subjectInput.value.trim(), category: categorySelect.value, message: messageInput.value.trim() } });
          await renderHelpdesk(root);
          return;
        } catch (e) {
          setMsg(newMsg, e.message, "error");
        }
      },
    },
    el("div", { class: "row" },
      el("div", { class: "field grow" }, el("label", { text: "Subject" }), subjectInput),
      el("div", { class: "field grow" }, el("label", { text: "Category" }), categorySelect)),
    el("div", { class: "field" }, el("label", { text: "Message" }), messageInput),
    el("button", { class: "btn gold", type: "submit", text: "Send to HelpDesk" }),
    newMsg);
    root.append(el("section", { class: "card", style: "margin-top: 20px;" }, el("h2", { text: "Send a message" }), newForm));

    const listBox = el("div", { class: "entry-list" });
    const detailBox = el("div", { style: "margin-top: 12px;" });

    async function openTicket(id) {
      clear(detailBox);
      try {
        const res = await api("/v1/support/tickets/" + encodeURIComponent(id));
        const messages = el("div", { class: "ticket-messages" });
        for (const m of res.messages) {
          messages.append(el("div", { class: "ticket-msg " + (m.author_type === "staff" ? "staff" : "member") },
            el("div", { class: "meta", text: (m.author_type === "staff" ? "HelpDesk" : "@" + (m.author_handle || profile.member.handle)) + " / " + formatDate(m.created_at) }),
            el("div", { text: m.body })));
        }
        const panel = el("div", { class: "notice" },
          el("h3", {}, res.ticket.subject + " ", statusPill(res.ticket.status)),
          messages);
        if (res.ticket.status !== "closed") {
          const replyInput = el("textarea", { maxlength: "4000", placeholder: "Write a reply" });
          const replyMsg = el("p", { class: "msg" });
          panel.append(
            el("div", { class: "field" }, el("label", { text: "Reply" }), replyInput),
            el("div", { class: "row", style: "margin-top: 8px;" },
              el("button", {
                class: "btn small", type: "button", text: "Send reply",
                onclick: async () => { setMsg(replyMsg, ""); try { await api("/v1/support/tickets/" + encodeURIComponent(id) + "/messages", { method: "POST", body: { message: replyInput.value } }); await renderHelpdesk(root); await openTicket(id); } catch (e) { setMsg(replyMsg, e.message, "error"); } },
              }),
              el("button", {
                class: "btn ghost small", type: "button", text: "Close ticket",
                onclick: async () => { try { await api("/v1/support/tickets/" + encodeURIComponent(id) + "/close", { method: "POST", body: {} }); await renderHelpdesk(root); await openTicket(id); } catch (e) { setMsg(replyMsg, e.message, "error"); } },
              })),
            replyMsg);
        }
        detailBox.append(panel);
      } catch (e) {
        detailBox.append(el("p", { class: "msg error", text: e.message }));
      }
    }

    if (!ticketsRes.tickets.length) listBox.append(el("p", { class: "muted small", text: "No tickets yet." }));
    for (const t of ticketsRes.tickets) {
      listBox.append(el("div", { class: "history-row" },
        el("div", { class: "what" }, t.subject, " ", statusPill(t.status), t.priority ? el("span", { class: "pill warn", text: "priority", style: "margin-left: 6px;" }) : null),
        el("div", { class: "meta", text: t.id + " / " + t.category + " / " + formatDate(t.updated_at) }),
        el("div", { class: "row", style: "margin-top: 6px;" }, el("button", { class: "btn ghost small", type: "button", text: "Open ticket", onclick: () => openTicket(t.id) }))));
    }
    root.append(el("section", { class: "card", style: "margin-top: 20px;" }, el("h2", { text: "Your tickets" }), listBox, detailBox));
  }

  function renderTotp(box) {
    clear(box);
    if (totpNotice) box.append(el("p", { class: "msg ok", text: totpNotice }));
    if (profile.member.totp_activated) {
      box.append(el("p", { text: "Two-step sign-in is on. You will enter a 6-digit code from your authenticator app at each sign-in." }));
      return;
    }
    if (!totpEnroll) {
      box.append(
        el("p", { class: "muted small", text: "Add a 6-digit code from an authenticator app to protect your sign-in." }),
        el("button", {
          class: "btn ghost small", type: "button", text: "Set up two-step sign-in",
          onclick: async () => {
            try { totpEnroll = await api("/v1/me/totp/enroll", { method: "POST", body: {} }); totpNotice = ""; renderTotp(box); } catch (e) { showError(e.message); }
          },
        }));
      return;
    }
    const codeInput = el("input", { inputmode: "numeric", pattern: "[0-9]{6}", maxlength: "6", placeholder: "6-digit code", autocomplete: "one-time-code" });
    const msg = el("p", { class: "msg" });
    box.append(
      el("p", { class: "small", text: "Add this key to your authenticator app, then enter the code it shows." }),
      el("p", { class: "code", text: totpEnroll.secret }),
      el("p", { class: "small" }, el("a", { href: totpEnroll.otpauth_url, text: "Open in an authenticator app" })),
      el("div", { class: "field" }, el("label", { text: "6-digit code" }), codeInput),
      el("div", { class: "row" },
        el("button", {
          class: "btn small", type: "button", text: "Turn on two-step sign-in",
          onclick: async (event) => {
            const button = event.currentTarget;
            setMsg(msg, "");
            button.disabled = true;
            try {
              await api("/v1/me/totp/activate", { method: "POST", body: { code: codeInput.value.trim() } });
              totpEnroll = null;
              totpNotice = "Two-step sign-in is now on.";
              await loadProfile();
              renderTotp(box);
              return;
            } catch (e) {
              setMsg(msg, e.message, "error");
            }
            button.disabled = false;
          },
        }),
        el("button", { class: "btn ghost small", type: "button", text: "Cancel", onclick: () => { totpEnroll = null; renderTotp(box); } })),
      msg);
  }

  async function renderSettings(root) {
    clear(root);
    await loadProfile();
    let eligibleCorps = [];
    try {
      const corpsRes = await api("/v1/corporations");
      eligibleCorps = (corpsRes.corporations || []).filter((c) => c.role === "director" || c.role === "treasurer");
    } catch (e) { eligibleCorps = []; }
    const m = profile.member;
    const totpBox = el("div");
    const pairMsg = el("p", { class: "msg" });
    const pairInput = el("input", { placeholder: "XXX-XXX", autocomplete: "off" });
    const corpSelect = el("select");
    for (const c of eligibleCorps) corpSelect.append(el("option", { value: c.id, text: c.name + " / " + c.treasury_account_id + " (" + c.treasury_balance + ")" }));
    const pairForm = el("form", {
      class: "row",
      onsubmit: async (event) => {
        event.preventDefault();
        setMsg(pairMsg, "");
        const code = pairInput.value.trim();
        if (!eligibleCorps.length) { setMsg(pairMsg, "A pocket POS or vending machine needs a corporation business account where you are director or treasurer.", "error"); return; }
        if (!code) { setMsg(pairMsg, "Enter the code shown on the pocket computer or vending machine.", "error"); return; }
        try {
          const res = await api("/v1/pair/approve", { method: "POST", body: { code, corporation_id: corpSelect.value } });
          setMsg(pairMsg, res.label + " approved for " + (res.corporation_name || "the corporation") + ". Payments go to the business account. The computer will finish setup in a few seconds.", "ok");
          pairInput.value = "";
        } catch (e) {
          setMsg(pairMsg, e.message, "error");
        }
      },
    },
    el("div", { class: "field grow" }, el("label", { text: "Business account (corporation)" }), corpSelect),
    el("div", { class: "field grow" }, el("label", { text: "Pairing code" }), pairInput),
    el("button", { class: "btn small", type: "submit", text: "Approve code" }));
    root.append(
      el("div", { class: "section-head" }, el("h1", { text: "Settings" })),
      el("section", { class: "card" },
        el("h2", { text: "Membership" }),
        el("div", { class: "table-wrap" }, el("table", {}, el("tbody", {},
          el("tr", {}, el("th", { text: "Handle" }), el("td", { text: "@" + m.handle })),
          el("tr", {}, el("th", { text: "Member ID" }), el("td", { text: m.id })),
          el("tr", {}, el("th", { text: "Email" }), el("td", { text: m.email || "None" })),
          el("tr", {}, el("th", { text: "Account type" }), el("td", { text: profile.tier ? profile.tier.name : "Member" })),
          el("tr", {}, el("th", { text: "Credit score" }), el("td", { text: String(m.credit_score) })),
          el("tr", {}, el("th", { text: "Member since" }), el("td", { text: formatDate(m.created_at) })))))),
      el("section", { class: "card", style: "margin-top: 20px;" }, el("h2", { text: "Two-step sign-in" }), totpBox),
      el("section", { class: "card", style: "margin-top: 20px;" },
        el("h2", { text: "Pair a pocket POS or vending machine" }),
        el("p", { class: "hint", text: "A Pocket POS or vending machine links only to a corporation business account where you are a director or treasurer. Card payments go to that corporation Treasury Account." }),
        eligibleCorps.length ? null : el("p", { class: "hint", text: "You have no corporation business account to link. Create a corporation in Business banking, or ask its director to add you as treasurer." }),
        el("p", { class: "hint", text: "Run the EUC installer on the computer, pick Pocket POS or Vending machine and enter the code it shows here." }),
        el("div", { style: "margin-top: 10px;" }, pairForm, pairMsg)),
      el("section", { class: "card", style: "margin-top: 20px;" },
        el("h2", { text: "Point of sale payments" }),
        el("p", { class: "hint", text: "A Pocket POS takes card payments for your corporation business account. It saves each payment in euc-pos-log.csv on the pocket computer. The same payments for your corporations are listed here." }),
        el("a", { class: "btn ghost small", href: "/v1/pos/log.csv", text: "Download POS payments (CSV)" })),
      el("section", { class: "card", style: "margin-top: 20px;" },
        el("h2", { text: "More" }),
        el("p", { class: "small" }, el("a", { href: "/app#business", text: "Business banking" })),
        el("p", { class: "small" }, el("a", { href: "/helpdesk", text: "Public HelpDesk and FAQ" }))));
    renderTotp(totpBox);
  }

  async function renderDeposits(root) {
    clear(root);
    const [res] = await Promise.all([api("/v1/deposits")]);
    await loadProfile();
    const accounts = openAccounts().filter((a) => ["checking", "savings"].includes(a.kind));
    if (depositNotice) {
      root.append(el("p", { class: "msg ok", role: "status", text: depositNotice }));
      depositNotice = "";
    }
    root.append(
      el("div", { class: "section-head" }, el("h1", { text: "Term deposits" })),
      el("p", { class: "quickfacts" },
        el("span", {}, el("strong", { text: res.min }), "Minimum"),
        el("span", {}, el("strong", { text: res.certificate_fee }), "Printed certificate fee"),
        el("span", {}, el("strong", { text: res.early_penalty_percent + "%" }), "Early withdrawal penalty on interest")),
      el("p", { class: "hint", text: "A term deposit keeps your money for a fixed number of days at a fixed simple interest rate. Interest is paid at maturity with the principal. The payout goes to your " + res.default_payout_kind + " account. Term deposits do not renew automatically. A full payout is available on the maturity date." }));

    const openMsg = el("p", { class: "msg", role: "status" });
    const termSelect = el("select", {});
    for (const t of res.terms) termSelect.append(el("option", { value: String(t.days), text: t.label + " / " + t.apr_percent + " APR" }));
    const sourceSelect = el("select", {});
    fillAccountSelect(sourceSelect, accounts, accounts[0] && accounts[0].id);
    const amountInput = el("input", { inputmode: "decimal", placeholder: "500.00", value: "500.00" });
    const openForm = el("form", {
      class: "stack",
      onsubmit: async (event) => {
        event.preventDefault();
        setMsg(openMsg, "");
        const cents = parseDollars(amountInput.value);
        if (cents === null || cents <= 0) { setMsg(openMsg, "Enter an amount like 500.00.", "error"); return; }
        if (!sourceSelect.value) { setMsg(openMsg, "You need an open checking or savings account.", "error"); return; }
        try {
          const out = await api("/v1/deposits", { method: "POST", body: { from_account: sourceSelect.value, term_days: Number(termSelect.value), amount_cents: cents } });
          depositNotice = "Term deposit " + out.deposit.id + " opened for " + out.deposit.principal + ". " + out.payout_note;
          await renderDeposits(root);
        } catch (e) {
          setMsg(openMsg, e.message, "error");
        }
      },
    },
    el("div", { class: "row" },
      el("div", { class: "field grow" }, el("label", { text: "Term" }), termSelect),
      el("div", { class: "field grow" }, el("label", { text: "Pay from" }), sourceSelect)),
    el("div", { class: "field" }, el("label", { text: "Amount (dollars)" }), amountInput),
    el("p", { class: "hint", text: "Interest is simple daily interest for the full term. If you close a term deposit before maturity, " + res.early_penalty_percent + "% of the interest earned so far is kept as a penalty. The principal is returned." }),
    el("button", { class: "btn gold", type: "submit", text: "Open term deposit" }),
    openMsg);
    const calcBox = el("div", { class: "calc-box" });
    const calcMsg = el("p", { class: "msg", role: "status" });
    let calcTimer = null;
    const runQuote = async () => {
      const cents = parseDollars(amountInput.value);
      if (cents === null || cents <= 0) { setMsg(calcMsg, "Enter an amount like 500.00 to see the earnings.", "error"); return; }
      try {
        const q = await api("/v1/deposits/quote", { method: "POST", body: { term_days: Number(termSelect.value), amount_cents: cents } });
        clear(calcBox);
        calcBox.append(
          el("div", { class: "quickfacts" },
            el("span", {}, el("strong", { text: q.apr_percent }), "APR"),
            el("span", {}, el("strong", { text: q.maturity_interest }), "Interest at maturity"),
            el("span", {}, el("strong", { text: q.maturity_total }), "Total at maturity"),
            el("span", {}, el("strong", { text: q.maturity_date }), "Maturity date"),
            el("span", {}, el("strong", { text: formatMoney(q.daily_interest_cents) }), "Interest a day")),
          el("p", { class: "hint", text: "If you close early, " + q.early_penalty_percent + "% of the interest earned so far is kept as a penalty. The principal comes back." }));
        if (q.early_checkpoints.length) {
          const rows = el("tbody");
          for (const c of q.early_checkpoints) rows.append(el("tr", {}, el("td", { text: c.elapsed }), el("td", { class: "num", text: c.gross_interest }), el("td", { class: "num", text: c.penalty }), el("td", { class: "num", text: c.net_interest }), el("td", { class: "num", text: c.value })));
          calcBox.append(el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "If closed after" }), el("th", { class: "num", text: "Interest earned" }), el("th", { class: "num", text: "Penalty" }), el("th", { class: "num", text: "Interest kept" }), el("th", { class: "num", text: "You get back" }))), rows)));
        }
        setMsg(calcMsg, "");
      } catch (e) { setMsg(calcMsg, e.message, "error"); }
    };
    const scheduleQuote = () => { if (calcTimer) clearTimeout(calcTimer); calcTimer = setTimeout(runQuote, 300); };
    amountInput.addEventListener("input", scheduleQuote);
    termSelect.addEventListener("change", runQuote);
    const calcButton = el("button", { class: "btn ghost", type: "button", text: "Calculate earnings", onclick: runQuote });
    const canOpen = accounts.length > 0;
    root.append(
      el("section", { class: "card", style: "margin-top: 20px;" }, el("h2", { text: "Open a term deposit" }), canOpen ? openForm : el("p", { class: "muted", text: "You need an open checking or savings account to open a term deposit." })),
      el("section", { class: "card", style: "margin-top: 20px;" }, el("h2", { text: "Investment earnings calculator" }), el("p", { class: "hint", text: "Change the amount or term above to see the interest and the full payout before you open a term deposit. No money moves until you press Open term deposit." }), calcButton, calcBox, calcMsg));
    runQuote();

    const list = el("div", { class: "stack" });
    const liveDeposits = res.deposits.filter((d) => !d.redeemed_at);
    if (!liveDeposits.length) list.append(el("p", { class: "muted", text: "No term deposits yet. Closed term deposits are in the Archive." }));
    for (const d of liveDeposits) {
      const actionMsg = el("p", { class: "msg", role: "status" });
      const cardEl = el("section", { class: "card" },
        el("h2", {}, d.id + " ", statusPill(d.status)),
        el("div", { class: "quickfacts" },
          el("span", {}, el("strong", { text: d.principal }), "Principal"),
          el("span", {}, el("strong", { text: d.apr_percent }), "APR / " + d.term_label),
          el("span", {}, el("strong", { text: d.maturity_date }), d.status === "active" ? d.days_left + " days left" : "Maturity date"),
          el("span", {}, el("strong", { text: d.maturity_interest }), "Interest at maturity"),
          el("span", {}, el("strong", { text: d.maturity_total }), "Total at maturity")),
        el("p", { class: "hint", text: "Opened " + formatDate(d.opened_at) + (d.source_account_name ? " from " + d.source_account_name : "") + (d.payout_account_name ? ". Payout account " + d.payout_account_name : "") + " (" + (d.payout_account_id || "default") + ")." }));
      if (d.status === "active" || d.status === "matured") {
        cardEl.append(el("div", { class: "quickfacts" },
          el("span", {}, el("strong", { text: d.paid_cents > 0 ? d.paid : d.accrued_interest }), "Interest so far"),
          el("span", {}, el("strong", { text: d.early_penalty }), "Early penalty if closed today"),
          el("span", {}, el("strong", { text: d.early_return }), "Early payout today")));
      } else {
        cardEl.append(el("p", { class: "hint", text: "Closed " + formatDate(d.redeemed_at) + ". Interest paid " + d.paid + (d.penalty_cents > 0 ? " after a penalty of " + formatMoney(d.penalty_cents) : "") + "." }));
      }
      const actions = el("div", { class: "row", style: "margin-top: 10px;" });
      if (d.status === "active" || d.status === "matured") {
        actions.append(el("button", {
          class: "btn small" + (d.status === "matured" ? " gold" : ""), type: "button", text: d.status === "matured" ? "Pay out now" : "Withdraw early",
          onclick: async () => {
            const text = d.status === "matured" ? "Pay out " + d.maturity_total + " to your payout account now?" : "Close this term deposit early? You will get about " + d.early_return + " and pay a penalty of " + d.early_penalty + " from the interest.";
            if (!window.confirm(text)) return;
            setMsg(actionMsg, "");
            try {
              const out = await api("/v1/deposits/" + encodeURIComponent(d.id) + "/withdraw", { method: "POST", body: {} });
              depositNotice = out.early ? "Term deposit " + d.id + " closed early. " + out.total + " paid to your account." : "Term deposit " + d.id + " paid out. " + out.total + " went to your account.";
              await renderDeposits(root);
            } catch (e) { setMsg(actionMsg, e.message, "error"); }
          },
        }));
      }
      if (!d.certificate_requested_at) {
        actions.append(el("button", {
          class: "btn ghost small", type: "button", text: "Order printed certificate (" + res.certificate_fee + ")",
          onclick: async () => {
            if (!window.confirm("Order a printed certificate for " + res.certificate_fee + "? The fee comes from your open account.")) return;
            setMsg(actionMsg, "");
            try {
              await api("/v1/deposits/" + encodeURIComponent(d.id) + "/certificate", { method: "POST", body: {} });
              depositNotice = "Certificate ordered for " + d.id + ". Download it below, or ask staff to print it at the cheque desk.";
              await renderDeposits(root);
            } catch (e) { setMsg(actionMsg, e.message, "error"); }
          },
        }));
      } else {
        actions.append(el("a", { class: "btn ghost small", href: "/v1/deposits/" + encodeURIComponent(d.id) + "/certificate.pdf", text: "Download certificate (PDF)" }));
      }
      cardEl.append(actions, actionMsg);
      list.append(cardEl);
    }
    root.append(el("div", { style: "margin-top: 20px;" }, list));
  }

  async function renderLoans(root) {
    clear(root);
    const [res] = await Promise.all([api("/v1/loans")]);
    await loadProfile();
    const accounts = openAccounts().filter((a) => ["checking", "savings"].includes(a.kind));
    if (loanNotice) {
      root.append(el("p", { class: "msg ok", role: "status", text: loanNotice }));
      loanNotice = "";
    }
    root.append(
      el("div", { class: "section-head" }, el("h1", { text: "Personal loans" })),
      el("p", { class: "quickfacts" },
        el("span", {}, el("strong", { text: "$100 to $25,000" }), "Loan amount"),
        el("span", {}, el("strong", { text: "3 to 60 months" }), "Term"),
        el("span", {}, el("strong", { text: "3" }), "Most active loans")),
      el("p", { class: "hint", text: "Monthly payments come from checking. A payment within 7 days after the due date is not late. A late payment adds the larger of $15 or 2% of the payment and lowers your credit score. Two missed payments put the loan in default and freeze your checking and savings accounts for staff review. Paying off early costs $50, or is free for Century members." }),
      res.summary.debt_limit_overridden ? el("p", { class: "notice", text: "Staff set your maximum debt to " + res.summary.debt_limit + " instead of the credit score limit. Available debt: " + res.summary.available_debt + "." }) : null);

    const pending = res.loans.filter((l) => l.status === "cheque_pending");
    for (const l of pending) {
      root.append(el("p", { class: "notice", text: "Loan " + l.id + " is approved and waits for its cheque. Sign in at an ATM with a printer and choose Print loan cheque to print it. Interest starts when the cheque is printed." }));
    }

    const activeCount = res.loans.filter((l) => ["active", "cheque_pending"].includes(l.status)).length;
    const applyMsg = el("p", { class: "msg", role: "status" });
    const quoteBox = el("div", { class: "quickfacts hidden" });
    const amountInput = el("input", { inputmode: "decimal", placeholder: "1000.00", value: "1000.00" });
    const termSelect = el("select", {});
    for (const m of [3, 6, 12, 18, 24, 36, 48, 60]) termSelect.append(el("option", { value: String(m), text: m + " months" }));
    termSelect.value = "12";
    const purposeInput = el("input", { maxlength: "140", placeholder: "e.g. Tools or bike repair" });
    const payoutSelect = el("select", {}, el("option", { value: "checking", text: "Pay to my checking account" }), el("option", { value: "cheque", text: "Certified loan cheque printed at an ATM" }));
    const showQuote = async () => {
      const cents = parseDollars(amountInput.value);
      if (cents === null || cents <= 0) { setMsg(applyMsg, "Enter an amount like 1000.00.", "error"); return; }
      clear(quoteBox);
      try {
        const q = await api("/v1/loans/quote", { method: "POST", body: { amount_cents: cents, term_months: Number(termSelect.value) } });
        quoteBox.append(
          el("span", {}, el("strong", { text: q.apr_percent }), "APR"),
          el("span", {}, el("strong", { text: q.monthly_payment }), "Monthly payment"),
          el("span", {}, el("strong", { text: q.total_interest }), "Total interest"),
          el("span", {}, el("strong", { text: q.total_repay }), "Total to repay"));
        quoteBox.classList.remove("hidden");
        setMsg(applyMsg, "");
      } catch (e) { setMsg(applyMsg, e.message, "error"); }
    };
    const applyForm = el("form", {
      class: "stack",
      onsubmit: async (event) => {
        event.preventDefault();
        setMsg(applyMsg, "");
        const cents = parseDollars(amountInput.value);
        if (cents === null || cents <= 0) { setMsg(applyMsg, "Enter an amount like 1000.00.", "error"); return; }
        try {
          const out = await api("/v1/loans/apply", { method: "POST", body: { amount_cents: cents, term_months: Number(termSelect.value), purpose: purposeInput.value.trim(), payout_method: payoutSelect.value } });
          if (out.decision === "declined") loanNotice = "Loan request " + out.loan.id + " was declined. Your credit score must be at least 520 to apply.";
          else if (out.decision === "review") loanNotice = "Loan request " + out.loan.id + " was sent to staff for review.";
          else if (out.decision === "cheque_pending") loanNotice = "Loan " + out.loan.id + " is approved. Print the loan cheque at an ATM with a printer.";
          else loanNotice = "Loan " + out.loan.id + " is approved at " + out.apr_percent + " APR. " + out.monthly_payment + " each month. The money is in your checking account.";
          await renderLoans(root);
        } catch (e) { setMsg(applyMsg, e.message, "error"); }
      },
    },
    el("div", { class: "row" },
      el("div", { class: "field grow" }, el("label", { text: "Amount (dollars)" }), amountInput),
      el("div", { class: "field grow" }, el("label", { text: "Term" }), termSelect)),
    el("div", { class: "field" }, el("label", { text: "Purpose" }), purposeInput),
    el("div", { class: "field" }, el("label", { text: "Payout" }), payoutSelect),
    el("div", { class: "row" },
      el("button", { class: "btn ghost", type: "button", text: "Get quote", onclick: showQuote }),
      el("button", { class: "btn gold", type: "submit", text: "Apply for loan" })),
    quoteBox, applyMsg);
    root.append(el("section", { class: "card", style: "margin-top: 20px;" }, el("h2", { text: "Apply for a personal loan" }),
      activeCount >= 3 ? el("p", { class: "muted", text: "You hold the maximum of 3 active personal loans. Pay off a loan before you apply for another." }) : applyForm));

    const list = el("div", { class: "stack", style: "margin-top: 20px;" });
    const liveLoans = res.loans.filter((l) => !ARCHIVED_LOAN_STATUSES.includes(l.status));
    if (!liveLoans.length) list.append(el("p", { class: "muted", text: "No loan requests or loans yet. Closed loans are in the Archive." }));
    for (const l of liveLoans) {
      const actionMsg = el("p", { class: "msg", role: "status" });
      const head = el("h2", {}, l.id + " / " + l.product_name + " ", statusPill(l.status));
      const facts = el("div", { class: "quickfacts" },
        el("span", {}, el("strong", { text: l.principal }), "Approved amount"),
        el("span", {}, el("strong", { text: l.apr_percent }), "APR / " + l.term_months + " months"),
        el("span", {}, el("strong", { text: l.monthly_payment }), "Monthly payment"));
      if (l.status === "active" || l.status === "defaulted") {
        facts.append(el("span", {}, el("strong", { text: l.balance_left }), "Balance left"), el("span", {}, el("strong", { text: l.next_due_date || "None" }), "Next due date"), el("span", {}, el("strong", { text: l.payoff }), "Full payoff today"));
      }
      const item = el("section", { class: "card" }, head, facts,
        el("p", { class: "hint", text: "Purpose: " + l.purpose + ". Payout: " + (l.payout_method === "cheque" ? "certified cheque" : "checking") + ". Opened " + formatDate(l.opened_at) + (l.staff_note ? ". Staff note: " + l.staff_note : "") + (l.plan_note ? ". Payment plan: " + l.plan_note : "") + "." }));
      if (l.status === "active" || l.status === "defaulted") {
        item.append(el("div", { class: "quickfacts" },
          el("span", {}, el("strong", { text: l.accrued_interest }), "Accrued interest"),
          el("span", {}, el("strong", { text: l.fees }), "Fees owed"),
          el("span", {}, el("strong", { text: l.early_payoff_fee }), "Early payoff fee"),
          el("span", {}, el("strong", { text: String(l.on_time_payments) }), "On-time payments"),
          el("span", {}, el("strong", { text: String(l.missed_payments) }), "Missed payments")));
      }
      if (l.status === "active" && accounts.length) {
        const fromSelect = el("select", {});
        fillAccountSelect(fromSelect, accounts, accounts[0].id);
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
              const out = await api("/v1/loans/" + encodeURIComponent(l.id) + "/payments", { method: "POST", body: { from_account: fromSelect.value, amount_cents: cents, idempotency_key: newKey() } });
              loanNotice = out.payoff ? "Loan " + l.id + " is paid off in full. Thank you." : "Loan payment of " + out.amount + " received. Balance left " + out.loan.balance_left + ".";
              await renderLoans(root);
            } catch (e) { setMsg(actionMsg, e.message, "error"); }
          },
        },
        el("div", { class: "field grow" }, el("label", { text: "Pay from" }), fromSelect),
        el("div", { class: "field" }, el("label", { text: "Amount (dollars)" }), payInput),
        el("button", { class: "btn small", type: "submit", text: "Make payment" }),
        el("button", {
          class: "btn ghost small", type: "button", text: "Pay off in full (" + l.payoff + ")",
          onclick: () => { payInput.value = (l.payoff_cents / 100).toFixed(2); payForm.requestSubmit(); },
        }));
        item.append(el("h3", { text: "Make a payment" }), payForm);
        item.append(el("p", { class: "hint", text: "The monthly payment covers accrued interest first, then fees, then principal. A full payoff must be the exact payoff amount, which includes the early payoff fee. Extra payments go straight to principal and interest." }));
      } else if (l.status === "active") {
        item.append(el("p", { class: "hint", text: "Open a checking account to make loan payments." }));
      }
      if (l.status === "pending_review") {
        item.append(el("div", { class: "row", style: "margin-top: 8px;" }, el("button", {
          class: "btn ghost small", type: "button", text: "Withdraw request",
          onclick: async () => {
            if (!window.confirm("Withdraw loan request " + l.id + "?")) return;
            try {
              await api("/v1/loans/" + encodeURIComponent(l.id) + "/withdraw", { method: "POST", body: {} });
              loanNotice = "Loan request " + l.id + " was withdrawn.";
              await renderLoans(root);
            } catch (e) { setMsg(actionMsg, e.message, "error"); }
          },
        })));
      }
      if (l.status === "cheque_pending") {
        item.append(el("p", { class: "notice", text: "Go to an ATM with a printer and choose Print loan cheque. The cheque is certified by the bank. Deposit it to checking in online banking or at an ATM." }));
      }
      if (l.schedule.length) {
        const rows = el("tbody");
        for (const s of l.schedule) {
          rows.append(el("tr", {},
            el("td", { text: s.due_date }),
            el("td", { class: "num", text: s.payment }),
            el("td", { class: "num", text: formatMoney(s.principal_paid_cents) }),
            el("td", { class: "num", text: formatMoney(s.interest_paid_cents) }),
            el("td", {}, statusPill(s.status))));
        }
        item.append(el("details", { style: "margin-top: 10px;" }, el("summary", { text: "Payment schedule (" + l.term_months + " months)" }),
          el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Due date" }), el("th", { class: "num", text: "Payment" }), el("th", { class: "num", text: "Principal" }), el("th", { class: "num", text: "Interest" }), el("th", { text: "Status" }))), rows))));
      }
      item.append(actionMsg);
      list.append(item);
    }
    root.append(list);
  }

  async function renderArchive(root) {
    clear(root);
    const [cardsRes, creditRes, depositsRes, loansRes] = await Promise.all([api("/v1/cards"), api("/v1/credit"), api("/v1/deposits"), api("/v1/loans")]);
    await loadProfile();
    root.append(
      el("div", { class: "section-head" }, el("h1", { text: "Archive" })),
      el("p", { class: "muted", text: "Cancelled cards, closed loans, closed term deposits and replaced credit accounts are kept here for your records." }));

    const cancelled = cardsRes.cards.filter((c) => c.status === "cancelled");
    const cardBox = el("div", { class: "entry-list" });
    if (!cancelled.length) cardBox.append(el("p", { class: "muted small", text: "No cancelled cards." }));
    for (const c of cancelled) {
      const color = CARD_COLORS[c.kind] || "green";
      cardBox.append(el("div", { class: "history-row archive-card " + color },
        el("div", { class: "what" }, CARD_KIND_NAMES[c.kind] + (c.label ? " - " + c.label : "") + " / ending " + c.last4 + " ", statusPill("cancelled")),
        el("div", { class: "meta", text: c.id + " / made " + formatDate(c.created_at) + (c.cancelled_at ? " / cancelled " + formatDate(c.cancelled_at) : "") })));
    }

    const closedLoans = loansRes.loans.filter((l) => ARCHIVED_LOAN_STATUSES.includes(l.status));
    const loanBox = el("div", { class: "entry-list" });
    if (!closedLoans.length) loanBox.append(el("p", { class: "muted small", text: "No closed loans." }));
    for (const l of closedLoans) {
      loanBox.append(el("div", { class: "history-row" },
        el("div", { class: "what" }, l.id + " / " + l.product_name + " / " + l.principal + " ", statusPill(l.status)),
        el("div", { class: "meta", text: l.apr_percent + " APR / " + l.term_months + " months / opened " + formatDate(l.opened_at) + (l.closed_at ? " / closed " + formatDate(l.closed_at) : "") + (l.purpose ? " / " + l.purpose : "") })));
    }

    const closedDeposits = depositsRes.deposits.filter((d) => Boolean(d.redeemed_at));
    const depositBox = el("div", { class: "entry-list" });
    if (!closedDeposits.length) depositBox.append(el("p", { class: "muted small", text: "No closed term deposits." }));
    for (const d of closedDeposits) {
      depositBox.append(el("div", { class: "history-row" },
        el("div", { class: "what" }, d.id + " / " + d.principal + " / " + d.term_label + " at " + d.apr_percent + " ", statusPill(d.status)),
        el("div", { class: "meta", text: "Opened " + formatDate(d.opened_at) + " / closed " + formatDate(d.redeemed_at) + " / interest paid " + d.paid + (d.penalty_cents > 0 ? " / penalty " + formatMoney(d.penalty_cents) : "") })));
    }

    const closedCredit = creditRes.accounts.filter((a) => a.status === "closed");
    const creditBox = el("div", { class: "entry-list" });
    if (!closedCredit.length) creditBox.append(el("p", { class: "muted small", text: "No replaced credit accounts." }));
    for (const a of closedCredit) {
      creditBox.append(el("div", { class: "history-row" },
        el("div", { class: "what" }, a.product_name + " / limit " + a.credit_limit + " ", statusPill(a.status)),
        el("div", { class: "meta", text: a.id + " / opened " + formatDate(a.opened_at) + " / replaced by a higher limit account" })));
    }

    root.append(
      el("section", { class: "card" }, el("h2", { text: "Cancelled cards" }), cardBox),
      el("section", { class: "card", style: "margin-top: 16px;" }, el("h2", { text: "Closed loans" }), loanBox),
      el("section", { class: "card", style: "margin-top: 16px;" }, el("h2", { text: "Closed term deposits" }), depositBox),
      el("section", { class: "card", style: "margin-top: 16px;" }, el("h2", { text: "Replaced credit accounts" }), creditBox));
  }

  const RENDER = {
    accounts: renderAccounts,
    transfers: renderTransfers,
    cards: renderCards,
    credit: renderCredit,
    deposits: renderDeposits,
    loans: renderLoans,
    archive: renderArchive,
    business: (root) => (window.EUCBusiness ? window.EUCBusiness.render(root) : Promise.resolve()),
    cheques: renderCheques,
    statements: renderStatements,
    helpdesk: renderHelpdesk,
    settings: renderSettings,
  };

  function currentSection() {
    const hash = (window.location.hash || "#accounts").slice(1).split("?")[0];
    return SECTIONS.includes(hash) ? hash : "accounts";
  }

  async function show() {
    for (const timer of pollers.splice(0)) clearInterval(timer);
    clearCardTimers();
    const name = currentSection();
    for (const s of SECTIONS) byId("sec-" + s).classList.toggle("hidden", s !== name);
    for (const a of document.querySelectorAll("#sidenav a")) a.classList.toggle("active", a.dataset.section === name);
    const mobileName = ["accounts", "transfers", "cards", "credit"].includes(name) ? name : "more";
    for (const node of document.querySelectorAll("#mobile-tabs [data-mobile]")) node.classList.toggle("active", node.dataset.mobile === mobileName);
    setMobileSheet(false);
    try {
      await loadProfile();
      await RENDER[name](byId("sec-" + name));
      showError("");
      byId("loading").classList.add("hidden");
      byId("view").classList.remove("hidden");
    } catch (e) {
      if (e.status === 401 || e.status === 403) { window.location.href = "/"; return; }
      showError(e.message);
    }
  }

  const mobileSheet = byId("mobile-sheet");
  const mobileBackdrop = byId("mobile-sheet-backdrop");
  const mobileMore = byId("mobile-more");
  function setMobileSheet(open) {
    if (!mobileSheet) return;
    mobileSheet.classList.toggle("open", open);
    mobileBackdrop.classList.toggle("open", open);
    mobileSheet.setAttribute("aria-hidden", open ? "false" : "true");
    mobileMore.setAttribute("aria-expanded", open ? "true" : "false");
  }
  if (mobileMore) {
    mobileMore.addEventListener("click", () => setMobileSheet(!mobileSheet.classList.contains("open")));
    mobileBackdrop.addEventListener("click", () => setMobileSheet(false));
    byId("mobile-sheet-close").addEventListener("click", () => setMobileSheet(false));
    for (const a of mobileSheet.querySelectorAll("a")) a.addEventListener("click", () => setMobileSheet(false));
  }

  window.addEventListener("hashchange", show);
  byId("signout").addEventListener("click", async () => {
    try { await api("/v1/auth/logout", { method: "POST", body: {} }); } catch (e) { /* ignore */ }
    window.location.href = "/";
  });
  show();
})();
