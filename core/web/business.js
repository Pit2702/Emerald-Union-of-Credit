(function () {
  const { api, el, clear, formatMoney, formatDate, parseDollars, setMsg, newKey } = EUC;

  let profile = null;
  let corpList = [];
  let myInvoices = [];
  let currentCorp = null;
  let currentInvoices = [];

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

  function pill(text) {
    return el("span", { class: text === "open" || text === "active" || text === "outstanding" ? "pill warn" : "pill", text });
  }

  function renderCorpList() {
    const box = document.getElementById("corp-list");
    clear(box);
    if (!corpList.length) {
      box.append(el("p", { class: "muted small", text: "You are not an officer of any corporation yet." }));
      return;
    }
    for (const corp of corpList) {
      const active = currentCorp && currentCorp.id === corp.id;
      const row = el("div", { class: "history-row" },
        el("div", { class: "what", text: corp.name }),
        el("div", { class: "amount", text: corp.treasury_balance }),
        el("div", { class: "meta", text: corp.registration + " / Your role: " + corp.role + " / Treasury " + corp.treasury_account_id }),
        el("div", { class: "meta" }, el("button", {
          class: "btn small " + (active ? "ghost" : "gold"), type: "button", text: active ? "Open" : "Open books",
          onclick: () => openCorp(corp.id),
        })));
      box.append(row);
    }
  }

  function renderMyInvoices() {
    const box = document.getElementById("invoice-list");
    clear(box);
    if (!myInvoices.length) {
      box.append(el("p", { class: "muted small", text: "No invoices for you." }));
      return;
    }
    for (const invoice of myInvoices) {
      const row = el("div", { class: "history-row" },
        el("div", { class: "what", text: invoice.corporation_name + " / " + invoice.number + " / " + invoice.amount }),
        el("div", { class: "amount", text: invoice.status }),
        el("div", { class: "meta", text: (invoice.memo ? invoice.memo + " / " : "") + "Due " + (invoice.due_at ? invoice.due_at.slice(0, 10) : "on receipt") }));
      if (invoice.status === "open") {
        row.append(el("div", { class: "meta" }, el("button", {
          class: "btn small gold", type: "button", text: "Pay invoice",
          onclick: async (event) => {
            const button = event.currentTarget;
            button.disabled = true;
            try {
              const res = await api("/v1/invoices/" + encodeURIComponent(invoice.id) + "/pay", { method: "POST", body: { from_account: document.getElementById("pay-from").value, idempotency_key: newKey() } });
              setMsg(document.getElementById("invoice-pay-msg"), "Invoice " + invoice.number + " paid. New balance: " + res.from.balance + ".", "ok");
              await loadAll();
            } catch (e) {
              setMsg(document.getElementById("invoice-pay-msg"), e.message, "error");
              button.disabled = false;
            }
          },
        })));
      }
      box.append(row);
    }
  }

  function renderCorp() {
    const detail = document.getElementById("corp-detail");
    const hint = document.getElementById("corp-hint");
    clear(detail);
    if (!currentCorp) {
      detail.classList.add("hidden");
      hint.classList.remove("hidden");
      return;
    }
    hint.classList.add("hidden");
    detail.classList.remove("hidden");
    const corp = currentCorp;
    const isDirector = corp.your_role === "director";
    const canBank = isDirector || corp.your_role === "treasurer";

    detail.append(
      el("div", null,
        el("p", { class: "eyebrow dark", text: corp.registration + " / " + (corp.industry || "General") }),
        el("h2", { style: "font-family: Georgia, serif; font-size: 1.5rem;", text: corp.name }),
        el("p", { class: "muted small", text: "Your role: " + corp.your_role })),
      el("div", { class: "account" },
        el("div", { class: "name" }, el("span", { text: "Treasury account" }), pill(corp.treasury.status)),
        el("div", { class: "balance", text: corp.treasury.balance }),
        el("div", { class: "id", text: corp.treasury.id })));

    const officers = el("table");
    officers.append(el("thead", null, el("tr", null, el("th", { text: "Officer" }), el("th", { text: "Role" }), el("th", { text: "Title" }), el("th", { text: "" }))));
    const officerBody = el("tbody");
    for (const officer of corp.officers) {
      const removeCell = el("td");
      if (isDirector) {
        removeCell.append(el("button", {
          class: "btn small danger", type: "button", text: "Remove",
          onclick: async () => {
            try {
              await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/officers/" + encodeURIComponent(officer.member_id), { method: "DELETE" });
              await openCorp(corp.id);
            } catch (e) { setMsg(document.getElementById("corp-action-msg"), e.message, "error"); }
          },
        }));
      }
      officerBody.append(el("tr", null, el("td", { text: "@" + officer.handle }), el("td", { text: officer.role }), el("td", { text: officer.title || "" }), removeCell));
    }
    officers.append(officerBody);
    detail.append(el("div", null, el("h3", { style: "font-size: 0.95rem;", text: "Officers" }), el("div", { class: "table-wrap" }, officers)));

    if (isDirector) {
      const officerHandle = el("input", { placeholder: "handle", autocomplete: "off" });
      const officerRole = el("select");
      for (const role of ["employee", "treasurer", "director"]) officerRole.append(el("option", { value: role, text: role }));
      const officerTitle = el("input", { placeholder: "Title (optional)", maxlength: "40" });
      detail.append(el("div", { class: "row" },
        el("div", { class: "field grow" }, el("label", { text: "Add or change officer" }), officerHandle),
        el("div", { class: "field" }, el("label", { text: "Role" }), officerRole),
        el("div", { class: "field grow" }, el("label", { text: "Title" }), officerTitle),
        el("button", {
          class: "btn small ghost", type: "button", text: "Save officer",
          onclick: async () => {
            try {
              await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/officers", { method: "POST", body: { handle: officerHandle.value.trim(), role: officerRole.value, title: officerTitle.value.trim() } });
              setMsg(document.getElementById("corp-action-msg"), "Officer saved.", "ok");
              await openCorp(corp.id);
            } catch (e) { setMsg(document.getElementById("corp-action-msg"), e.message, "error"); }
          },
        })));
    }

    if (canBank) {
      const cards = el("table");
      cards.append(el("thead", null, el("tr", null, el("th", { text: "Card" }), el("th", { text: "Holder" }), el("th", { text: "Status" }), el("th", { text: "" }))));
      const cardsBody = el("tbody");
      for (const card of corp.cards) {
        const actions = el("td");
        if (card.status === "active" || card.status === "frozen") {
          actions.append(el("button", {
            class: "btn small ghost", type: "button", text: card.status === "frozen" ? "Unfreeze" : "Freeze",
            onclick: async () => {
              try {
                await api("/v1/cards/" + encodeURIComponent(card.id) + "/freeze", { method: "POST", body: { frozen: card.status !== "frozen" } });
                await openCorp(corp.id);
              } catch (e) { setMsg(document.getElementById("corp-action-msg"), e.message, "error"); }
            },
          }), " ");
          actions.append(el("button", {
            class: "btn small danger", type: "button", text: "Cancel",
            onclick: async () => {
              if (!window.confirm("Cancel this company card?")) return;
              try {
                await api("/v1/cards/" + encodeURIComponent(card.id) + "/cancel", { method: "POST", body: {} });
                await openCorp(corp.id);
              } catch (e) { setMsg(document.getElementById("corp-action-msg"), e.message, "error"); }
            },
          }));
        }
        cardsBody.append(el("tr", null,
          el("td", { text: (card.label || "Company card") + " / ends " + card.last4 + " / expires " + card.expiry }),
          el("td", { text: card.holder_handle ? "@" + card.holder_handle : "" }),
          el("td", null, pill(card.status)),
          actions));
      }
      cards.append(cardsBody);
      detail.append(el("div", null, el("h3", { style: "font-size: 0.95rem;", text: "Company cards" }), el("div", { class: "table-wrap" }, cards)));

      const cardHandle = el("input", { placeholder: "holder handle", autocomplete: "off" });
      const cardLabel = el("input", { placeholder: "Card name", maxlength: "40" });
      const cardPin = el("input", { inputmode: "numeric", maxlength: "4", placeholder: "4-digit PIN", autocomplete: "off" });
      const cardLimit = el("input", { inputmode: "decimal", placeholder: "Daily limit (optional)" });
      detail.append(el("div", { class: "row" },
        el("div", { class: "field grow" }, el("label", { text: "Issue a company card" }), cardHandle),
        el("div", { class: "field grow" }, el("label", { text: "Name" }), cardLabel),
        el("div", { class: "field" }, el("label", { text: "PIN" }), cardPin),
        el("div", { class: "field" }, el("label", { text: "Limit a day" }), cardLimit),
        el("button", {
          class: "btn small ghost", type: "button", text: "Issue card",
          onclick: async () => {
            const body = { handle: cardHandle.value.trim(), label: cardLabel.value.trim(), pin: cardPin.value.trim() };
            if (cardLimit.value.trim()) {
              const cents = parseDollars(cardLimit.value);
              if (cents === null || cents <= 0) { setMsg(document.getElementById("corp-action-msg"), "Daily limit must be an amount like 50.00.", "error"); return; }
              body.daily_limit_cents = cents;
            }
            try {
              const res = await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/cards", { method: "POST", body });
              setMsg(document.getElementById("corp-action-msg"), "Company card issued ending " + res.card.last4 + ". Number: " + res.card.number + ", CVV " + res.card.cvv + ".", "ok");
              await openCorp(corp.id);
            } catch (e) { setMsg(document.getElementById("corp-action-msg"), e.message, "error"); }
          },
        })));

      const trTo = el("input", { placeholder: "handle or ACC-123456", autocomplete: "off" });
      const trAmount = el("input", { inputmode: "decimal", placeholder: "100.00" });
      const trMemo = el("input", { placeholder: "Memo (optional)", maxlength: "140" });
      detail.append(el("div", { class: "row" },
        el("div", { class: "field grow" }, el("label", { text: "Pay to (handle or account)" }), trTo),
        el("div", { class: "field" }, el("label", { text: "Amount" }), trAmount),
        el("div", { class: "field grow" }, el("label", { text: "Memo" }), trMemo),
        el("button", {
          class: "btn small gold", type: "button", text: "Send from treasury",
          onclick: async () => {
            const cents = parseDollars(trAmount.value);
            if (cents === null || cents <= 0) { setMsg(document.getElementById("corp-action-msg"), "Enter an amount like 100.00.", "error"); return; }
            const to = trTo.value.trim();
            if (!to) { setMsg(document.getElementById("corp-action-msg"), "Enter a handle or account.", "error"); return; }
            const body = { amount_cents: cents, memo: trMemo.value.trim(), idempotency_key: newKey() };
            if (/^ACC-\d{6}$/i.test(to)) body.to_account = to.toUpperCase();
            else body.to_handle = to.replace(/^@/, "");
            try {
              const res = await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/transfers", { method: "POST", body });
              setMsg(document.getElementById("corp-action-msg"), "Sent " + formatMoney(res.amount_cents) + ". Treasury balance: " + res.from.balance + ".", "ok");
              trAmount.value = "";
              trMemo.value = "";
              await loadAll();
              await openCorp(corp.id);
            } catch (e) { setMsg(document.getElementById("corp-action-msg"), e.message, "error"); }
          },
        })));

      const invoicesTable = el("table");
      invoicesTable.append(el("thead", null, el("tr", null, el("th", { text: "Number" }), el("th", { text: "Customer" }), el("th", { class: "num", text: "Amount" }), el("th", { text: "Memo" }), el("th", { text: "Due" }), el("th", { text: "Status" }), el("th", { text: "" }))));
      const invoiceBody = el("tbody");
      for (const invoice of currentInvoices) {
        const action = el("td");
        if (invoice.status === "open") {
          action.append(el("button", {
            class: "btn small danger", type: "button", text: "Void",
            onclick: async () => {
              try {
                await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/invoices/" + encodeURIComponent(invoice.id) + "/void", { method: "POST", body: {} });
                await openCorp(corp.id);
              } catch (e) { setMsg(document.getElementById("corp-action-msg"), e.message, "error"); }
            },
          }));
        }
        invoiceBody.append(el("tr", null,
          el("td", { text: invoice.number }),
          el("td", { text: invoice.customer_handle ? "@" + invoice.customer_handle : "" }),
          el("td", { class: "num", text: invoice.amount }),
          el("td", { text: invoice.memo || "" }),
          el("td", { text: invoice.due_at ? invoice.due_at.slice(0, 10) : "" }),
          el("td", null, pill(invoice.status)),
          action));
      }
      invoicesTable.append(invoiceBody);
      detail.append(el("div", null, el("h3", { style: "font-size: 0.95rem;", text: "Invoices sent" }), el("div", { class: "table-wrap" }, invoicesTable)));

      const invCustomer = el("input", { placeholder: "customer handle", autocomplete: "off" });
      const invAmount = el("input", { inputmode: "decimal", placeholder: "50.00" });
      const invMemo = el("input", { placeholder: "What for (optional)", maxlength: "140" });
      const invDue = el("input", { inputmode: "numeric", placeholder: "Days", value: "30" });
      detail.append(el("div", { class: "row" },
        el("div", { class: "field grow" }, el("label", { text: "Send an invoice" }), invCustomer),
        el("div", { class: "field" }, el("label", { text: "Amount" }), invAmount),
        el("div", { class: "field grow" }, el("label", { text: "Memo" }), invMemo),
        el("div", { class: "field" }, el("label", { text: "Due in days" }), invDue),
        el("button", {
          class: "btn small ghost", type: "button", text: "Send invoice",
          onclick: async () => {
            const cents = parseDollars(invAmount.value);
            if (cents === null || cents <= 0) { setMsg(document.getElementById("corp-action-msg"), "Enter an amount like 50.00.", "error"); return; }
            try {
              const res = await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/invoices", { method: "POST", body: { customer_handle: invCustomer.value.trim(), amount_cents: cents, memo: invMemo.value.trim(), due_days: Number(invDue.value) || 30 } });
              setMsg(document.getElementById("corp-action-msg"), "Invoice " + res.invoice.number + " sent to @" + res.invoice.customer_handle + " for " + res.invoice.amount + ".", "ok");
              invAmount.value = "";
              invMemo.value = "";
              invCustomer.value = "";
              await openCorp(corp.id);
            } catch (e) { setMsg(document.getElementById("corp-action-msg"), e.message, "error"); }
          },
        })));

      const payrollBox = el("textarea", { rows: "4", placeholder: "One person per line: handle amount memo\nbob 30.00 June shift\ncarol 25.00", style: "width: 100%; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; font: inherit; font-family: ui-monospace, Menlo, monospace;" });
      detail.append(el("div", { class: "stack" },
        el("label", { text: "Run payroll from treasury" }),
        payrollBox,
        el("button", {
          class: "btn small gold", type: "button", text: "Pay everyone on the list",
          onclick: async () => {
            const items = [];
            for (const raw of payrollBox.value.split("\n")) {
              const line = raw.trim();
              if (!line) continue;
              const parts = line.split(/\s+/);
              if (parts.length < 2) { setMsg(document.getElementById("corp-action-msg"), "Each line needs a handle and an amount: " + line, "error"); return; }
              const cents = parseDollars(parts[1]);
              if (cents === null || cents <= 0) { setMsg(document.getElementById("corp-action-msg"), "Bad amount in line: " + line, "error"); return; }
              items.push({ handle: parts[0].replace(/^@/, ""), amount_cents: cents, memo: parts.slice(2).join(" ") });
            }
            if (!items.length) { setMsg(document.getElementById("corp-action-msg"), "Add at least one line to the payroll list.", "error"); return; }
            try {
              const res = await api("/v1/corporations/" + encodeURIComponent(corp.id) + "/payroll", { method: "POST", body: { items, idempotency_key: newKey() } });
              setMsg(document.getElementById("corp-action-msg"), "Payroll paid " + res.count + " people, total " + res.total + ".", "ok");
              payrollBox.value = "";
              await loadAll();
              await openCorp(corp.id);
            } catch (e) { setMsg(document.getElementById("corp-action-msg"), e.message, "error"); }
          },
        })));
    }

    detail.append(el("p", { class: "msg", id: "corp-action-msg", role: "status" }));
  }

  async function openCorp(id) {
    try {
      const [corpRes, invoiceRes] = await Promise.all([api("/v1/corporations/" + encodeURIComponent(id)), api("/v1/corporations/" + encodeURIComponent(id) + "/invoices")]);
      currentCorp = corpRes.corporation;
      currentInvoices = invoiceRes.invoices;
    } catch (e) {
      setMsg(document.getElementById("corp-msg"), e.message, "error");
      return;
    }
    renderCorp();
    renderCorpList();
  }

  async function loadAll() {
    const [me, corpRes, invoiceRes] = await Promise.all([api("/v1/me"), api("/v1/corporations"), api("/v1/invoices")]);
    profile = me;
    corpList = corpRes.corporations;
    myInvoices = invoiceRes.invoices;
    document.getElementById("who").textContent = "@" + profile.member.handle;
    fillAccounts(document.getElementById("pay-from"), openAccounts(), true);
    renderCorpList();
    renderMyInvoices();
  }

  async function start() {
    try {
      await loadAll();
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
    if (currentCorp) await openCorp(currentCorp.id);
  }

  document.getElementById("corp-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    setMsg(document.getElementById("corp-msg"), "");
    const name = document.getElementById("corp-name").value.trim();
    if (name.length < 2) { setMsg(document.getElementById("corp-msg"), "Enter a name of at least 2 characters.", "error"); return; }
    const button = event.currentTarget.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const res = await api("/v1/corporations", { method: "POST", body: { name, industry: document.getElementById("corp-industry").value.trim() } });
      setMsg(document.getElementById("corp-msg"), res.corporation.name + " is registered. Registration " + res.corporation.registration + ". Treasury " + res.corporation.treasury.id + ".", "ok");
      document.getElementById("corp-name").value = "";
      document.getElementById("corp-industry").value = "";
      await loadAll();
      await openCorp(res.corporation.id);
    } catch (e) {
      setMsg(document.getElementById("corp-msg"), e.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("signout").addEventListener("click", async () => {
    try { await api("/v1/auth/logout", { method: "POST", body: {} }); } catch (e) { /* ignore */ }
    window.location.href = "/";
  });
  start();
})();
