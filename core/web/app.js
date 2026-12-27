(function () {
  const { api, el, clear, formatMoney, formatDate, parseDollars, setMsg, newKey, kindLabel } = EUC;

  let profile = null;
  let totpEnroll = null;
  let totpNotice = "";

  function showError(text) {
    const node = document.getElementById("error");
    node.textContent = text || "";
    node.classList.toggle("hidden", !text);
    document.getElementById("loading").classList.add("hidden");
  }

  function kindName(kind) {
    return kind === "savings" ? "Savings" : "Checking";
  }

  function renderAccounts() {
    const box = document.getElementById("accounts");
    clear(box);
    for (const account of profile.accounts) {
      box.append(el("div", { class: "account" },
        el("div", { class: "name" },
          el("span", { text: kindName(account.kind) }),
          account.status !== "open" ? el("span", { class: "pill warn", text: account.status }) : null),
        el("div", { class: "balance", text: account.balance }),
        el("div", { class: "id", text: account.name + " / " + account.id })));
    }
  }

  function fillSelect(select, accounts, keep) {
    const previous = keep ? select.value : null;
    clear(select);
    for (const account of accounts) {
      select.append(el("option", { value: account.id, text: kindName(account.kind) + " / " + account.id + " (" + account.balance + ")" }));
    }
    if (previous && accounts.some((a) => a.id === previous)) select.value = previous;
  }

  function renderSelects() {
    const openAccounts = profile.accounts.filter((a) => a.status === "open");
    fillSelect(document.getElementById("tr-from"), openAccounts, true);
    fillSelect(document.getElementById("history-account"), profile.accounts, true);
    const transferButton = document.querySelector("#transfer-form button[type=submit]");
    transferButton.disabled = openAccounts.length === 0;
    if (openAccounts.length === 0) setMsg(document.getElementById("transfer-msg"), "No open account can send money.", "error");
  }

  async function loadHistory() {
    const accountId = document.getElementById("history-account").value;
    const box = document.getElementById("history");
    if (!accountId) {
      clear(box);
      box.append(el("p", { class: "muted small", text: "No account to show." }));
      return;
    }
    try {
      const res = await api("/v1/accounts/" + encodeURIComponent(accountId) + "/history?limit=30");
      clear(box);
      if (!res.entries.length) {
        box.append(el("p", { class: "muted small", text: "No activity yet." }));
        return;
      }
      for (const entry of res.entries) {
        const positive = entry.amount_cents >= 0;
        box.append(el("div", { class: "history-row" },
          el("div", { class: "what", text: kindLabel(entry.kind) + (entry.memo ? " - " + entry.memo : "") }),
          el("div", { class: "amount " + (positive ? "pos" : "neg"), text: (positive ? "+" : "") + formatMoney(entry.amount_cents) }),
          el("div", { class: "meta", text: formatDate(entry.created_at) + " / Balance after " + formatMoney(entry.balance_after_cents) })));
      }
    } catch (e) {
      clear(box);
      box.append(el("p", { class: "msg error", text: e.message }));
    }
  }

  function renderTotp() {
    const box = document.getElementById("totp-box");
    clear(box);
    if (totpNotice) box.append(el("p", { class: "msg ok", text: totpNotice }));
    if (profile.member.totp_activated) {
      box.append(el("p", { text: "Two-step sign-in is on. You will enter a 6-digit code from your authenticator app at each sign-in." }));
      return;
    }
    if (!totpEnroll) {
      box.append(
        el("p", { class: "muted small", text: "Add a 6-digit code from an authenticator app to protect your sign-in." }),
        el("button", { class: "btn ghost small", type: "button", text: "Set up two-step sign-in", onclick: startTotpEnroll }));
      return;
    }
    const codeInput = el("input", { id: "totp-code", inputmode: "numeric", pattern: "[0-9]{6}", maxlength: "6", placeholder: "6-digit code", autocomplete: "one-time-code" });
    const msg = el("p", { class: "msg" });
    box.append(
      el("p", { class: "small", text: "Add this key to your authenticator app, then enter the code it shows." }),
      el("p", { class: "code", text: totpEnroll.secret }),
      el("p", { class: "small" }, el("a", { href: totpEnroll.otpauth_url, text: "Open in an authenticator app" })),
      el("div", { class: "field" }, el("label", { for: "totp-code", text: "6-digit code" }), codeInput),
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
              await refresh();
              return;
            } catch (e) {
              setMsg(msg, e.message, "error");
            }
            button.disabled = false;
          },
        }),
        el("button", {
          class: "btn ghost small", type: "button", text: "Cancel",
          onclick: () => { totpEnroll = null; renderTotp(); },
        })),
      msg);
  }

  async function startTotpEnroll() {
    try {
      totpEnroll = await api("/v1/me/totp/enroll", { method: "POST", body: {} });
      totpNotice = "";
      renderTotp();
    } catch (e) {
      setMsg(document.getElementById("transfer-msg"), e.message, "error");
    }
  }

  async function loadNotifications() {
    const box = document.getElementById("notif-box");
    clear(box);
    try {
      const res = await api("/v1/notifications?limit=6");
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
      box.append(el("p", { class: "msg error", text: e.message }));
    }
  }

  function renderProfile() {
    document.getElementById("who").textContent = "@" + profile.member.handle;
    document.getElementById("greeting").textContent = "Welcome, @" + profile.member.handle;
    document.getElementById("tier-line").textContent = (profile.tier ? profile.tier.name : "Member") + " member since " + formatDate(profile.member.created_at).split(",")[0];
    document.getElementById("member-id").textContent = "Tier: " + (profile.tier ? profile.tier.name : "Member");
    renderAccounts();
    renderSelects();
    renderTotp();
  }

  async function refresh() {
    try {
      profile = await api("/v1/me");
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        window.location.href = "/";
        return;
      }
      showError(e.message);
      return;
    }
    showError("");
    document.getElementById("loading").classList.add("hidden");
    document.getElementById("view").classList.remove("hidden");
    renderProfile();
    await Promise.all([loadHistory(), loadNotifications()]);
  }

  function bindTransfer() {
    const form = document.getElementById("transfer-form");
    const msg = document.getElementById("transfer-msg");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMsg(msg, "");
      const toRaw = document.getElementById("tr-to").value.trim();
      const amountCents = parseDollars(document.getElementById("tr-amount").value);
      if (!toRaw) { setMsg(msg, "Enter a handle or account number.", "error"); return; }
      if (amountCents === null || amountCents <= 0) { setMsg(msg, "Enter an amount like 25.00.", "error"); return; }
      const from = document.getElementById("tr-from").value;
      const memo = document.getElementById("tr-memo").value.trim();
      const body = { from_account: from, amount_cents: amountCents, idempotency_key: newKey() };
      if (memo) body.memo = memo;
      if (/^ACC-\d{6}$/i.test(toRaw)) body.to_account = toRaw.toUpperCase();
      else body.to_handle = toRaw.replace(/^@/, "");
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        const res = await api("/v1/transfers", { method: "POST", body });
        const feeText = res.fee_cents > 0 ? " Fee: " + formatMoney(res.fee_cents) + "." : "";
        setMsg(msg, "Sent " + formatMoney(res.amount_cents) + " to " + toRaw + "." + feeText + (res.replayed ? " This was a repeated request, so it was not sent twice." : ""), "ok");
        document.getElementById("tr-amount").value = "";
        document.getElementById("tr-memo").value = "";
        await refresh();
      } catch (e) {
        setMsg(msg, e.message, "error");
      } finally {
        button.disabled = false;
      }
    });
  }

  document.getElementById("notif-read-all").addEventListener("click", async () => {
    try {
      await api("/v1/notifications/read-all", { method: "POST", body: {} });
      await loadNotifications();
    } catch (e) {
      setMsg(document.getElementById("transfer-msg"), e.message, "error");
    }
  });
  document.getElementById("history-account").addEventListener("change", loadHistory);
  document.getElementById("history-refresh").addEventListener("click", loadHistory);
  document.getElementById("signout").addEventListener("click", async () => {
    try { await api("/v1/auth/logout", { method: "POST", body: {} }); } catch (e) { /* ignore */ }
    window.location.href = "/";
  });
  bindTransfer();
  refresh();
})();
