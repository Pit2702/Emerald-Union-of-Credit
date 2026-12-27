(function () {
  const { api, el, clear, formatMoney, formatDate, parseDollars, setMsg } = EUC;

  let profile = null;
  let cardList = [];
  let creditData = null;
  const revealed = {};
  const pinOpen = {};
  const pinMsg = {};

  function openAccounts() {
    return profile.accounts.filter((a) => a.status === "open");
  }

  function fillAccountSelect(select, accounts, keep) {
    const previous = keep ? select.value : null;
    clear(select);
    for (const account of accounts) {
      const kindName = account.kind === "savings" ? "Savings" : "Checking";
      select.append(el("option", { value: account.id, text: kindName + " / " + account.id + " (" + account.balance + ")" }));
    }
    if (previous && accounts.some((a) => a.id === previous)) select.value = previous;
  }

  function kindText(kind) {
    return kind === "credit" ? "Credit" : "Debit";
  }

  function statusPill(status) {
    const cls = status === "active" ? "pill" : "pill warn";
    return el("span", { class: cls, text: status });
  }

  function renderCards() {
    const box = document.getElementById("cards");
    clear(box);
    if (!cardList.length) {
      box.append(el("p", { class: "muted small", text: "You have no cards yet." }));
      return;
    }
    for (const card of cardList) {
      const full = revealed[card.id];
      const item = el("div", { class: "card-item" });
      item.append(
        el("div", { class: "meta" },
          el("strong", { text: card.label || kindText(card.kind) + " card" }),
          statusPill(card.status)),
        el("div", { class: "num", text: full ? full.number : "•••• •••• •••• " + card.last4 }),
        el("div", { class: "meta" },
          el("span", { text: kindText(card.kind) + " / " + (card.corporation_id ? "Company card" : card.member_id === profile.member.id ? "Personal" : "Company card") }),
          el("span", { text: "Expires " + card.expiry + (full ? " / CVV " + full.cvv : "") })));

      const actions = el("div", { class: "actions" });
      actions.append(el("button", {
        class: "btn small ghost", type: "button", text: full ? "Hide details" : "Show details",
        onclick: async () => {
          if (revealed[card.id]) { delete revealed[card.id]; renderCards(); return; }
          try {
            const res = await api("/v1/cards/" + encodeURIComponent(card.id));
            revealed[card.id] = res.card;
            renderCards();
          } catch (e) { setMsg(document.getElementById("cards-msg"), e.message, "error"); }
        },
      }));
      if (card.status === "active" || card.status === "frozen") {
        actions.append(el("button", {
          class: "btn small ghost", type: "button", text: card.status === "frozen" ? "Unfreeze" : "Freeze",
          onclick: async () => {
            try {
              await api("/v1/cards/" + encodeURIComponent(card.id) + "/freeze", { method: "POST", body: { frozen: card.status !== "frozen" } });
              setMsg(document.getElementById("cards-msg"), card.status === "frozen" ? "Card unfrozen." : "Card frozen. It cannot be used until you unfreeze it.", "ok");
              await load();
            } catch (e) { setMsg(document.getElementById("cards-msg"), e.message, "error"); }
          },
        }));
        actions.append(el("button", {
          class: "btn small ghost", type: "button", text: pinOpen[card.id] ? "Close PIN form" : "Change PIN",
          onclick: () => { pinOpen[card.id] = !pinOpen[card.id]; renderCards(); },
        }));
        actions.append(el("button", {
          class: "btn small danger", type: "button", text: "Cancel card",
          onclick: async () => {
            if (!window.confirm("Cancel this card? This cannot be undone.")) return;
            try {
              await api("/v1/cards/" + encodeURIComponent(card.id) + "/cancel", { method: "POST", body: {} });
              setMsg(document.getElementById("cards-msg"), "Card cancelled.", "ok");
              await load();
            } catch (e) { setMsg(document.getElementById("cards-msg"), e.message, "error"); }
          },
        }));
      }
      item.append(actions);

      if (pinOpen[card.id] && card.status !== "cancelled") {
        const oldPin = el("input", { inputmode: "numeric", maxlength: "4", placeholder: "Current PIN", autocomplete: "off" });
        const newPin = el("input", { inputmode: "numeric", maxlength: "4", placeholder: "New 4-digit PIN", autocomplete: "off" });
        const msg = el("p", { class: "msg", text: pinMsg[card.id] || "" });
        item.append(el("div", { class: "stack", style: "margin-top: 10px;" },
          el("div", { class: "row" },
            el("div", { class: "field grow" }, el("label", { text: "Current PIN", style: "color: #e3c77e;" }), oldPin),
            el("div", { class: "field grow" }, el("label", { text: "New PIN", style: "color: #e3c77e;" }), newPin)),
          el("button", {
            class: "btn small gold", type: "button", text: "Save new PIN",
            onclick: async () => {
              try {
                await api("/v1/cards/" + encodeURIComponent(card.id) + "/pin", { method: "POST", body: { old_pin: oldPin.value.trim(), new_pin: newPin.value.trim() } });
                pinOpen[card.id] = false;
                pinMsg[card.id] = "";
                setMsg(document.getElementById("cards-msg"), "PIN changed.", "ok");
                renderCards();
              } catch (e) { pinMsg[card.id] = e.message; msg.textContent = e.message; msg.className = "msg error"; }
            },
          }),
          msg));
      }
      box.append(item);
    }
  }

  function renderCredit() {
    document.getElementById("score-pill").textContent = "Credit score: " + creditData.credit_score;
    const box = document.getElementById("credit-box");
    clear(box);
    if (!creditData.accounts.length) {
      box.append(el("p", { class: "muted small", text: "No credit account yet. Open one to get a credit card and a limit." }));
      return;
    }
    for (const account of creditData.accounts) {
      box.append(el("div", { class: "account" },
        el("div", { class: "name" },
          el("span", { text: "Credit line / APR " + (account.apr_bps / 100).toFixed(2) + "%" }),
          statusPill(account.status)),
        el("div", { class: "balance", text: account.balance }),
        el("div", { class: "id", text: "Limit " + account.credit_limit + " / Available " + account.available + " / Statement day " + account.statement_day + " / " + account.id })));
    }

    const statBox = document.getElementById("credit-statements");
    clear(statBox);
    if (!creditData.statements.length) {
      statBox.append(el("p", { class: "muted small", text: "No statements yet. The first statement comes on your statement day." }));
    } else {
      const table = el("table");
      table.append(el("thead", null, el("tr", null,
        el("th", { text: "Period" }),
        el("th", { class: "num", text: "Statement" }),
        el("th", { class: "num", text: "Minimum due" }),
        el("th", { class: "num", text: "Paid" }),
        el("th", { text: "Due" }),
        el("th", { text: "Status" }))));
      const body = el("tbody");
      for (const st of creditData.statements) {
        body.append(el("tr", null,
          el("td", { text: st.period_start.slice(0, 7) }),
          el("td", { class: "num", text: formatMoney(st.statement_balance_cents) }),
          el("td", { class: "num", text: formatMoney(st.minimum_due_cents) }),
          el("td", { class: "num", text: formatMoney(st.paid_cents) }),
          el("td", { text: (st.due_at || "").slice(0, 10) }),
          el("td", null, statusPill(st.status))));
      }
      table.append(body);
      statBox.append(table);
    }

    const payCredit = document.getElementById("pay-credit");
    const extraCredit = document.getElementById("extra-credit");
    const active = creditData.accounts.filter((a) => a.status === "active");
    for (const select of [payCredit, extraCredit]) {
      const prev = select.value;
      clear(select);
      for (const account of active) select.append(el("option", { value: account.id, text: account.id + " (balance " + account.balance + ", limit " + account.credit_limit + ")" }));
      if (prev && active.some((a) => a.id === prev)) select.value = prev;
    }
    const hasActive = active.length > 0;
    payCredit.disabled = !hasActive;
    extraCredit.disabled = !hasActive;
    document.querySelector("#credit-pay-form button[type=submit]").disabled = !hasActive;
    document.querySelector("#credit-card-form button[type=submit]").disabled = !hasActive;
  }

  function render() {
    document.getElementById("who").textContent = "@" + profile.member.handle;
    fillAccountSelect(document.getElementById("debit-account"), openAccounts(), true);
    fillAccountSelect(document.getElementById("pay-from"), openAccounts(), true);
    renderCards();
    renderCredit();
  }

  async function load() {
    try {
      const [me, cardsRes, creditRes] = await Promise.all([api("/v1/me"), api("/v1/cards"), api("/v1/credit")]);
      profile = me;
      cardList = cardsRes.cards;
      creditData = creditRes;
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
  }

  function bindDebit() {
    const form = document.getElementById("debit-form");
    const msg = document.getElementById("debit-msg");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMsg(msg, "");
      const pin = document.getElementById("debit-pin").value.trim();
      const pin2 = document.getElementById("debit-pin2").value.trim();
      if (!/^\d{4}$/.test(pin)) { setMsg(msg, "PIN must be 4 digits.", "error"); return; }
      if (pin !== pin2) { setMsg(msg, "The two PINs do not match.", "error"); return; }
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        const res = await api("/v1/cards", { method: "POST", body: { account_id: document.getElementById("debit-account").value, label: document.getElementById("debit-label").value.trim(), pin } });
        revealed[res.card.id] = res.card;
        setMsg(msg, "Your debit card is ready. It ends in " + res.card.last4 + ".", "ok");
        document.getElementById("debit-pin").value = "";
        document.getElementById("debit-pin2").value = "";
        document.getElementById("debit-label").value = "";
        await load();
      } catch (e) {
        setMsg(msg, e.message, "error");
      } finally {
        button.disabled = false;
      }
    });
  }

  function bindCreditOpen() {
    const form = document.getElementById("credit-open-form");
    const msg = document.getElementById("credit-open-msg");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMsg(msg, "");
      const pin = document.getElementById("credit-open-pin").value.trim();
      if (!/^\d{4}$/.test(pin)) { setMsg(msg, "PIN must be 4 digits.", "error"); return; }
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        const res = await api("/v1/credit/open", { method: "POST", body: { pin, label: document.getElementById("credit-open-label").value.trim() } });
        revealed[res.card.id] = res.card;
        setMsg(msg, "Credit account open. Your card is " + res.card.number + " and your limit is " + res.credit.credit_limit + ".", "ok");
        document.getElementById("credit-open-pin").value = "";
        document.getElementById("credit-open-label").value = "";
        await load();
      } catch (e) {
        setMsg(msg, e.message, "error");
      } finally {
        button.disabled = false;
      }
    });
  }

  function bindCreditPay() {
    const form = document.getElementById("credit-pay-form");
    const msg = document.getElementById("credit-pay-msg");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMsg(msg, "");
      const amountCents = parseDollars(document.getElementById("pay-amount").value);
      if (amountCents === null || amountCents <= 0) { setMsg(msg, "Enter an amount like 25.00.", "error"); return; }
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        const res = await api("/v1/credit/pay", { method: "POST", body: { credit_account_id: document.getElementById("pay-credit").value, from_account: document.getElementById("pay-from").value, amount_cents: amountCents, idempotency_key: EUC.newKey() } });
        setMsg(msg, "Paid " + formatMoney(res.amount_cents) + ". New credit balance: " + res.credit.balance + ".", "ok");
        document.getElementById("pay-amount").value = "";
        await load();
      } catch (e) {
        setMsg(msg, e.message, "error");
      } finally {
        button.disabled = false;
      }
    });
  }

  function bindCreditCard() {
    const form = document.getElementById("credit-card-form");
    const msg = document.getElementById("credit-card-msg");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMsg(msg, "");
      const pin = document.getElementById("extra-pin").value.trim();
      if (!/^\d{4}$/.test(pin)) { setMsg(msg, "PIN must be 4 digits.", "error"); return; }
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        const res = await api("/v1/credit/cards", { method: "POST", body: { credit_account_id: document.getElementById("extra-credit").value, pin, label: document.getElementById("extra-label").value.trim() } });
        revealed[res.card.id] = res.card;
        setMsg(msg, "Your new credit card ends in " + res.card.last4 + ".", "ok");
        document.getElementById("extra-pin").value = "";
        document.getElementById("extra-label").value = "";
        await load();
      } catch (e) {
        setMsg(msg, e.message, "error");
      } finally {
        button.disabled = false;
      }
    });
  }

  document.getElementById("signout").addEventListener("click", async () => {
    try { await api("/v1/auth/logout", { method: "POST", body: {} }); } catch (e) { /* ignore */ }
    window.location.href = "/";
  });
  bindDebit();
  bindCreditOpen();
  bindCreditPay();
  bindCreditCard();
  load();
})();
