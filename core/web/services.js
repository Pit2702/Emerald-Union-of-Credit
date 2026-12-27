(function () {
  const { api, el, clear, formatMoney, formatDate, parseDollars, setMsg, newKey, kindLabel } = EUC;

  let profile = null;
  let chequesData = { issued: [], received: [] };
  let recurringList = [];
  let statementAccount = null;

  function openAccounts() {
    return profile.accounts.filter((a) => a.status === "open");
  }

  function kindName(kind) {
    return kind === "savings" ? "Savings" : "Checking";
  }

  function fillAccountSelect(select, accounts, keep, onlyKind) {
    const previous = keep ? select.value : null;
    const list = onlyKind ? accounts.filter((a) => a.kind === onlyKind) : accounts;
    clear(select);
    for (const account of list) {
      select.append(el("option", { value: account.id, text: kindName(account.kind) + " / " + account.id + " (" + account.balance + ")" }));
    }
    if (previous && list.some((a) => a.id === previous)) select.value = previous;
  }

  function chequeStatusClass(status) {
    return status === "outstanding" ? "pill warn" : status === "cleared" ? "pill" : "pill";
  }

  async function loadNotifications() {
    const box = document.getElementById("notif-list");
    try {
      const res = await api("/v1/notifications?limit=30");
      clear(box);
      if (!res.notifications.length) {
        box.append(el("p", { class: "muted small", text: "No notifications yet." }));
        return;
      }
      for (const item of res.notifications) {
        box.append(el("div", { class: "history-row" },
          el("div", { class: "what" }, item.title, item.read_at ? null : el("span", { class: "pill warn", text: "new", style: "margin-left: 6px;" })),
          el("div", { class: "meta", text: item.body + " / " + formatDate(item.created_at) })));
      }
    } catch (e) {
      clear(box);
      box.append(el("p", { class: "msg error", text: e.message }));
    }
  }

  function printCheque(cheque) {
    const box = document.getElementById("cheque-print");
    clear(box);
    const lines = [
      "EMERALD UNION OF CREDIT",
      "CHEQUE",
      "No: " + cheque.id,
      "Pay to: @" + cheque.payee_handle,
      "Amount: " + cheque.amount,
      cheque.memo ? "Memo: " + cheque.memo : "",
      "Series: " + cheque.series,
      "Drawer: @" + cheque.issuer_handle,
      "Account: " + cheque.issuer_account_id,
      "",
      "The payee deposits this cheque in their account.",
      "It expires 180 days after the date it was written.",
    ].filter(Boolean);
    box.append(el("div", { class: "print-box", text: lines.join("\n") }));
  }

  function renderCheques() {
    const issuedBox = document.getElementById("cheques-issued");
    const receivedBox = document.getElementById("cheques-received");
    clear(issuedBox);
    clear(receivedBox);
    if (!chequesData.issued.length) {
      issuedBox.append(el("p", { class: "muted small", text: "You have not written any cheques." }));
    } else {
      for (const cheque of chequesData.issued) {
        const row = el("div", { class: "history-row" },
          el("div", { class: "what", text: "To @" + cheque.payee_handle + " - " + cheque.amount + (cheque.memo ? " - " + cheque.memo : "") }),
          el("div", { class: "amount", text: cheque.status }),
          el("div", { class: "meta", text: cheque.id + " / " + formatDate(cheque.issued_at) }));
        if (cheque.status === "outstanding") {
          row.append(el("div", { class: "meta" }, el("button", {
            class: "btn small danger", type: "button", text: "Cancel cheque",
            onclick: async () => {
              try {
                await api("/v1/cheques/" + encodeURIComponent(cheque.id) + "/cancel", { method: "POST", body: {} });
                setMsg(document.getElementById("cheque-msg"), "Cheque " + cheque.id + " cancelled.", "ok");
                await loadCheques();
              } catch (e) { setMsg(document.getElementById("cheque-msg"), e.message, "error"); }
            },
          })));
        }
        issuedBox.append(row);
      }
    }
    if (!chequesData.received.length) {
      receivedBox.append(el("p", { class: "muted small", text: "No cheques are made out to you." }));
    } else {
      for (const cheque of chequesData.received) {
        const row = el("div", { class: "history-row" },
          el("div", { class: "what", text: "From @" + (cheque.issuer_handle || "unknown") + " - " + cheque.amount + (cheque.memo ? " - " + cheque.memo : "") }),
          el("div", { class: "amount", text: cheque.status }),
          el("div", { class: "meta", text: cheque.id + " / " + formatDate(cheque.issued_at) }));
        if (cheque.status === "outstanding") {
          row.append(el("div", { class: "meta" }, el("button", {
            class: "btn small gold", type: "button", text: "Deposit cheque",
            onclick: async (event) => {
              const button = event.currentTarget;
              button.disabled = true;
              try {
                const body = { account_id: document.getElementById("deposit-to").value };
                const res = await api("/v1/cheques/" + encodeURIComponent(cheque.id) + "/deposit", { method: "POST", body });
                setMsg(document.getElementById("cheque-msg"), "Cheque " + cheque.id + " deposited. New balance: " + res.account.balance + ".", "ok");
                await refresh();
              } catch (e) {
                setMsg(document.getElementById("cheque-msg"), e.message, "error");
                button.disabled = false;
              }
            },
          })));
        }
        receivedBox.append(row);
      }
    }
  }

  function renderRecurring() {
    const box = document.getElementById("recurring-list");
    clear(box);
    if (!recurringList.length) {
      box.append(el("p", { class: "muted small", text: "No standing payments." }));
      return;
    }
    for (const item of recurringList) {
      const row = el("div", { class: "history-row" },
        el("div", { class: "what", text: item.amount + " from " + item.from_account_id + " to " + item.to_account_id + " (" + item.remaining + " left)" }),
        el("div", { class: "amount", text: item.next_run_at ? formatDate(item.next_run_at) : "" }),
        el("div", { class: "meta", text: "Every " + item.interval_sec + " seconds" + (item.memo ? " / " + item.memo : "") }));
      row.append(el("div", { class: "meta" }, el("button", {
        class: "btn small danger", type: "button", text: "Cancel",
        onclick: async () => {
          try {
            await api("/v1/recurring/" + encodeURIComponent(item.id) + "/cancel", { method: "POST", body: {} });
            setMsg(document.getElementById("recurring-msg"), "Standing payment cancelled.", "ok");
            await loadRecurring();
          } catch (e) { setMsg(document.getElementById("recurring-msg"), e.message, "error"); }
        },
      })));
      box.append(row);
    }
  }

  async function loadCheques() {
    chequesData = await api("/v1/cheques");
    renderCheques();
  }

  async function loadRecurring() {
    recurringList = (await api("/v1/recurring")).recurring;
    renderRecurring();
  }

  async function loadStatements() {
    const accountId = document.getElementById("stmt-account").value;
    const listBox = document.getElementById("stmt-list");
    const detailBox = document.getElementById("stmt-detail");
    clear(listBox);
    clear(detailBox);
    setMsg(document.getElementById("stmt-msg"), "");
    if (!accountId) return;
    try {
      const res = await api("/v1/accounts/" + encodeURIComponent(accountId) + "/statements");
      statementAccount = accountId;
      if (!res.statements.length) {
        listBox.append(el("p", { class: "muted small", text: "No statements yet. The first one comes at the start of next month." }));
        return;
      }
      const table = el("table");
      table.append(el("thead", null, el("tr", null,
        el("th", { text: "Month" }),
        el("th", { class: "num", text: "Opening" }),
        el("th", { class: "num", text: "Closing" }),
        el("th", { class: "num", text: "Change" }),
        el("th", { text: "" }))));
      const body = el("tbody");
      for (const st of res.statements) {
        body.append(el("tr", null,
          el("td", { text: st.period_start.slice(0, 7) }),
          el("td", { class: "num", text: st.opening }),
          el("td", { class: "num", text: st.closing }),
          el("td", { class: "num", text: st.movement }),
          el("td", null,
            el("div", { class: "row" },
              el("button", { class: "btn small ghost", type: "button", text: "View", onclick: () => viewStatement(st.id) }),
              el("a", { class: "btn small ghost", href: "/v1/statements/" + encodeURIComponent(st.id) + ".csv", download: "", text: "CSV" })))));
      }
      table.append(body);
      listBox.append(table);
    } catch (e) {
      listBox.append(el("p", { class: "msg error", text: e.message }));
    }
  }

  async function viewStatement(id) {
    const box = document.getElementById("stmt-detail");
    clear(box);
    try {
      const res = await api("/v1/statements/" + encodeURIComponent(id));
      const st = res.statement;
      box.append(el("h3", { style: "margin-top: 16px; font-size: 0.95rem;", text: "Statement " + st.period_start.slice(0, 7) + " / " + st.account_id }));
      box.append(el("p", { class: "muted small", text: "Opening " + formatMoney(st.opening_cents) + " / Closing " + formatMoney(st.closing_cents) }));
      if (!res.entries.length) {
        box.append(el("p", { class: "muted small", text: "No entries in this month." }));
        return;
      }
      const table = el("table");
      table.append(el("thead", null, el("tr", null, el("th", { text: "Date" }), el("th", { text: "Details" }), el("th", { class: "num", text: "Amount" }), el("th", { class: "num", text: "Balance" }))));
      const body = el("tbody");
      for (const entry of res.entries) {
        body.append(el("tr", null,
          el("td", { text: (entry.created_at || "").slice(0, 10) }),
          el("td", { text: kindLabel(entry.kind) + (entry.memo ? " - " + entry.memo : "") }),
          el("td", { class: "num", text: (entry.amount_cents >= 0 ? "+" : "") + formatMoney(entry.amount_cents) }),
          el("td", { class: "num", text: formatMoney(entry.balance_after_cents) })));
      }
      table.append(body);
      box.append(el("div", { class: "table-wrap" }, table));
    } catch (e) {
      box.append(el("p", { class: "msg error", text: e.message }));
    }
  }

  function render() {
    document.getElementById("who").textContent = "@" + profile.member.handle;
    const open = openAccounts();
    fillAccountSelect(document.getElementById("cheque-account"), open, true, "checking");
    fillAccountSelect(document.getElementById("deposit-to"), open, true);
    fillAccountSelect(document.getElementById("note-account"), open, true, "checking");
    fillAccountSelect(document.getElementById("rec-from"), open, true);
    fillAccountSelect(document.getElementById("stmt-account"), profile.accounts, true);
    if (!document.getElementById("stmt-account").value && profile.accounts.length) {
      document.getElementById("stmt-account").value = profile.accounts[0].id;
    }
  }

  async function refresh() {
    try {
      const [me] = await Promise.all([api("/v1/me"), loadNotifications(), loadCheques(), loadRecurring()]);
      profile = me;
    } catch (e) {
      if (e.status === 401 || e.status === 403) { window.location.href = "/"; return; }
      const err = document.getElementById("error");
      err.textContent = e.message;
      err.classList.remove("hidden");
      document.getElementById("loading").classList.add("hidden");
      return;
    }
    document.getElementById("error").classList.add("hidden");
    document.getElementById("loading").classList.add("hidden");
    document.getElementById("view").classList.remove("hidden");
    render();
    if (statementAccount) await loadStatements();
  }

  function bindCheque() {
    const form = document.getElementById("cheque-form");
    const msg = document.getElementById("cheque-msg");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMsg(msg, "");
      const amountCents = parseDollars(document.getElementById("cheque-amount").value);
      if (amountCents === null || amountCents <= 0) { setMsg(msg, "Enter an amount like 40.00.", "error"); return; }
      const payee = document.getElementById("cheque-payee").value.trim().replace(/^@/, "");
      if (!payee) { setMsg(msg, "Enter the payee handle.", "error"); return; }
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        const res = await api("/v1/cheques", { method: "POST", body: { account_id: document.getElementById("cheque-account").value, payee_handle: payee, amount_cents: amountCents, memo: document.getElementById("cheque-memo").value.trim() } });
        printCheque(res.cheque);
        setMsg(msg, "Cheque " + res.cheque.id + " written to @" + payee + ". Print or write down the details below.", "ok");
        document.getElementById("cheque-amount").value = "";
        document.getElementById("cheque-memo").value = "";
        await loadCheques();
      } catch (e) {
        setMsg(msg, e.message, "error");
      } finally {
        button.disabled = false;
      }
    });
  }

  function bindNote() {
    const form = document.getElementById("note-form");
    const msg = document.getElementById("note-msg");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMsg(msg, "");
      const serial = document.getElementById("note-serial").value.trim().toUpperCase();
      const code = document.getElementById("note-code").value.trim().toUpperCase();
      if (!serial || !code) { setMsg(msg, "Enter the serial and the redeem code.", "error"); return; }
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        const res = await api("/v1/notes/redeem", { method: "POST", body: { serial, code, account_id: document.getElementById("note-account").value } });
        setMsg(msg, "Redeemed " + res.amount + " from note " + res.serial + ". New balance: " + res.account.balance + ".", "ok");
        document.getElementById("note-serial").value = "";
        document.getElementById("note-code").value = "";
        await refresh();
      } catch (e) {
        setMsg(msg, e.message, "error");
      } finally {
        button.disabled = false;
      }
    });
  }

  function bindRecurring() {
    const form = document.getElementById("recurring-form");
    const msg = document.getElementById("recurring-msg");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMsg(msg, "");
      const amountCents = parseDollars(document.getElementById("rec-amount").value);
      if (amountCents === null || amountCents <= 0) { setMsg(msg, "Enter an amount like 10.00.", "error"); return; }
      const remaining = Number(document.getElementById("rec-remaining").value);
      if (!Number.isInteger(remaining) || remaining < 1 || remaining > 365) { setMsg(msg, "Number of payments must be 1 to 365.", "error"); return; }
      const toHandle = document.getElementById("rec-to").value.trim().replace(/^@/, "");
      if (!toHandle) { setMsg(msg, "Enter the receiver handle.", "error"); return; }
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        await api("/v1/recurring", { method: "POST", body: { from_account: document.getElementById("rec-from").value, to_handle: toHandle, amount_cents: amountCents, interval_sec: Number(document.getElementById("rec-interval").value), remaining, memo: document.getElementById("rec-memo").value.trim() } });
        setMsg(msg, "Standing payment started.", "ok");
        document.getElementById("rec-amount").value = "";
        document.getElementById("rec-memo").value = "";
        await loadRecurring();
      } catch (e) {
        setMsg(msg, e.message, "error");
      } finally {
        button.disabled = false;
      }
    });
  }

  document.getElementById("notif-read-all").addEventListener("click", async () => {
    try { await api("/v1/notifications/read-all", { method: "POST", body: {} }); await loadNotifications(); } catch (e) { /* ignore */ }
  });
  document.getElementById("pair-approve").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const msg = document.getElementById("pair-msg");
    setMsg(msg, "");
    const code = document.getElementById("pair-code").value.trim();
    if (!code) { setMsg(msg, "Enter the code shown on the pocket computer.", "error"); return; }
    button.disabled = true;
    try {
      const res = await api("/v1/pair/approve", { method: "POST", body: { code } });
      setMsg(msg, res.label + " approved. The pocket computer will finish setup in a few seconds.", "ok");
      document.getElementById("pair-code").value = "";
    } catch (e) {
      setMsg(msg, e.message, "error");
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById("stmt-load").addEventListener("click", loadStatements);
  document.getElementById("stmt-account").addEventListener("change", () => { statementAccount = null; clear(document.getElementById("stmt-list")); clear(document.getElementById("stmt-detail")); });
  document.getElementById("signout").addEventListener("click", async () => {
    try { await api("/v1/auth/logout", { method: "POST", body: {} }); } catch (e) { /* ignore */ }
    window.location.href = "/";
  });
  bindCheque();
  bindNote();
  bindRecurring();
  refresh();
})();
