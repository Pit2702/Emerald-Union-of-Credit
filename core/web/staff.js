(function () {
  const { api, el, clear, formatMoney, formatDate, parseDollars, setMsg, kindLabel } = EUC;

  let staff = null;
  let tiers = [];
  let selectedMember = null;
  let memberDetailMsg = el("p", { class: "msg" });

  const canTell = () => staff && ["teller", "manager", "admin"].includes(staff.role);
  const canManage = () => staff && ["manager", "admin"].includes(staff.role);
  const canAudit = () => staff && ["auditor", "manager", "admin"].includes(staff.role);

  function percent(bps) {
    return (bps / 100).toFixed(2) + "%";
  }

  function memberLine(label, value) {
    return el("div", { class: "device-row" }, el("span", { class: "muted small", text: label }), el("strong", { text: value }));
  }

  async function loadTiers() {
    try {
      const res = await api("/v1/tiers");
      tiers = res.tiers;
      const tbody = document.querySelector("#staff-tiers tbody");
      clear(tbody);
      for (const tier of tiers) {
        tbody.append(el("tr", {},
          el("td", { text: tier.name }),
          el("td", { class: "num", text: formatMoney(tier.monthly_fee_cents) }),
          el("td", { class: "num", text: "+" + percent(tier.savings_bonus_bps) }),
          el("td", { class: "num", text: formatMoney(tier.transfer_limit_day_cents) }),
          el("td", { class: "num", text: formatMoney(tier.debit_daily_limit_cents) }),
          el("td", { class: "num", text: formatMoney(tier.credit_limit_cents) }),
          el("td", { class: "num", text: percent(tier.credit_apr_bps) }),
          el("td", { class: "num", text: tier.auto ? formatMoney(tier.min_deposit_cents) : "Staff only" })));
      }
    } catch (e) {
      setMsg(document.getElementById("audit-msg"), e.message, "error");
    }
  }

  function showLogin() {
    document.getElementById("staff-login").classList.remove("hidden");
    document.getElementById("staff-console").classList.add("hidden");
  }

  function showConsole() {
    document.getElementById("staff-login").classList.add("hidden");
    document.getElementById("staff-console").classList.remove("hidden");
    document.getElementById("staff-who").textContent = "@" + staff.handle;
    document.getElementById("staff-role").textContent = "Role: " + staff.role + (staff.totp_activated ? " / two-step sign-in on" : "");
    loadTiers();
    renderAuditBox();
  }

  function renderAuditBox() {
    const box = document.getElementById("audit-box");
    clear(box);
    if (!canAudit()) {
      box.append(el("p", { class: "muted small", text: "Audit tools need the auditor, manager or admin role." }));
      return;
    }
    box.append(el("button", {
      class: "btn small", type: "button", text: "Run audit and ledger check",
      onclick: async (event) => {
        const button = event.currentTarget;
        const msg = document.getElementById("audit-msg");
        setMsg(msg, "Running...");
        button.disabled = true;
        try {
          const res = await api("/v1/staff/audit");
          const ledger = res.ledger;
          const balances = res.balances;
          const text = (ledger.ok ? "Ledger: ok." : "Ledger: FAILED. " + (ledger.error || "")) + " " +
            ledger.transactions + " postings, " + ledger.entries + " entries. " +
            (balances.ok ? "Balances: ok." : "Balances: FAILED, " + balances.mismatched.length + " mismatched.") +
            " " + balances.accounts + " accounts checked.";
          setMsg(msg, text, res.ok ? "ok" : "error");
        } catch (e) {
          setMsg(msg, e.message, "error");
        } finally {
          button.disabled = false;
        }
      },
    }));
  }

  async function searchMembers(event) {
    if (event) event.preventDefault();
    const msg = document.getElementById("member-search-msg");
    const box = document.getElementById("member-results");
    const q = document.getElementById("member-q").value.trim();
    setMsg(msg, "");
    clear(box);
    try {
      const res = await api("/v1/staff/members?q=" + encodeURIComponent(q));
      if (!res.members.length) {
        box.append(el("p", { class: "muted small", text: "No members found." }));
        return;
      }
      for (const member of res.members) {
        box.append(el("div", { class: "member-row" },
          el("div", {},
            el("strong", { text: "@" + member.handle }),
            el("div", { class: "muted small", text: member.id + " / " + member.tier_id + " / " + member.total_deposits + (member.status !== "active" ? " / " + member.status : "") })),
          el("button", { class: "btn ghost small", type: "button", text: "Open", onclick: () => openMember(member.id) })));
      }
    } catch (e) {
      setMsg(msg, e.message, "error");
    }
  }

  async function openMember(id) {
    try {
      selectedMember = await api("/v1/staff/members/" + encodeURIComponent(id));
      renderMember();
    } catch (e) {
      setMsg(document.getElementById("member-search-msg"), e.message, "error");
    }
  }

  function renderMember() {
    const data = selectedMember;
    if (!data) return;
    const card = document.getElementById("member-detail-card");
    card.hidden = false;
    document.getElementById("member-detail-title").textContent = "@" + data.member.handle;
    const box = document.getElementById("member-detail");
    clear(box);
    memberDetailMsg = el("p", { class: "msg" });
    box.append(
      el("div", {},
        memberLine("Member id", data.member.id),
        memberLine("Tier", data.tier ? data.tier.name : data.member.tier_id),
        memberLine("Status", data.member.status),
        memberLine("Email", data.member.email || "None"),
        memberLine("Two-step sign-in", data.member.totp_activated ? "On" : "Off"),
        memberLine("Member since", formatDate(data.member.created_at))));

    const table = el("table", {},
      el("thead", {}, el("tr", {}, el("th", { text: "Account" }), el("th", { text: "Type" }), el("th", { class: "num", text: "Balance" }), el("th", { text: "Status" }), el("th", { text: "" }))));
    const tbody = el("tbody");
    for (const account of data.accounts) {
      const actions = el("td");
      if (canTell() && account.status !== "closed") {
        actions.append(el("button", {
          class: "btn ghost small", type: "button", text: account.status === "frozen" ? "Unfreeze" : "Freeze",
          onclick: async () => {
            setMsg(memberDetailMsg, "Working...");
            try {
              await api("/v1/staff/accounts/" + encodeURIComponent(account.id) + "/status", { method: "POST", body: { status: account.status === "frozen" ? "open" : "frozen" } });
              await openMember(data.member.id);
              setMsg(memberDetailMsg, "Account status changed.", "ok");
            } catch (e) {
              setMsg(memberDetailMsg, e.message, "error");
            }
          },
        }));
      }
      tbody.append(el("tr", {},
        el("td", { text: account.id + " / " + account.name }),
        el("td", { text: kindLabel(account.kind) }),
        el("td", { class: "num", text: account.balance }),
        el("td", { text: account.status }),
        actions));
    }
    table.append(tbody);
    box.append(el("div", { class: "table-wrap" }, table));

    if (canTell()) {
      const openAccounts = data.accounts.filter((a) => a.status !== "closed");
      const select = el("select");
      for (const account of openAccounts) select.append(el("option", { value: account.id, text: kindLabel(account.kind) + " / " + account.id + " (" + account.balance + ")" }));
      const amount = el("input", { inputmode: "decimal", placeholder: "50.00 or -50.00" });
      const reason = el("input", { placeholder: "Reason", maxlength: "140" });
      const msg = el("p", { class: "msg" });
      box.append(el("div", { class: "field" },
        el("label", { text: "Issue or recall funds" }),
        el("div", { class: "row" },
          el("div", { class: "field grow" }, el("span", { class: "hint", text: "Account" }), select),
          el("div", { class: "field grow" }, el("span", { class: "hint", text: "Amount (dollars)" }), amount),
          el("div", { class: "field grow" }, el("span", { class: "hint", text: "Reason" }), reason)),
        el("div", {},
          el("button", {
            class: "btn small gold", type: "button", text: "Post entry",
            onclick: async (event) => {
              const button = event.currentTarget;
              const cents = parseDollars(amount.value);
              setMsg(msg, "");
              if (cents === null || cents === 0) { setMsg(msg, "Enter a dollar amount that is not zero.", "error"); return; }
              if (reason.value.trim().length < 2) { setMsg(msg, "Enter a reason.", "error"); return; }
              button.disabled = true;
              try {
                await api("/v1/staff/issue", { method: "POST", body: { account_id: select.value, amount_cents: cents, reason: reason.value.trim(), idempotency_key: EUC.newKey() } });
                await openMember(data.member.id);
                setMsg(memberDetailMsg, "Entry posted.", "ok");
              } catch (e) {
                setMsg(msg, e.message, "error");
                button.disabled = false;
              }
            },
          })),
        msg));
    }

    if (canManage()) {
      const tierSelect = el("select");
      for (const tier of tiers) tierSelect.append(el("option", { value: tier.id, text: tier.name }));
      const currentTier = data.member.tier_id;
      if (tiers.some((t) => t.id === currentTier)) tierSelect.value = currentTier;
      const msg = el("p", { class: "msg" });
      box.append(el("div", { class: "field" },
        el("label", { text: "Tier" }),
        el("div", { class: "row" },
          el("div", { class: "field grow" }, tierSelect),
          el("button", {
            class: "btn small", type: "button", text: "Set tier",
            onclick: async (event) => {
              const button = event.currentTarget;
              setMsg(msg, "");
              button.disabled = true;
              try {
                await api("/v1/staff/members/" + encodeURIComponent(data.member.id) + "/tier", { method: "POST", body: { tier_id: tierSelect.value } });
                await openMember(data.member.id);
                setMsg(memberDetailMsg, "Tier updated.", "ok");
              } catch (e) {
                setMsg(msg, e.message, "error");
                button.disabled = false;
              }
            },
          }),
          el("button", {
            class: "btn ghost small", type: "button", text: "Use automatic tier",
            onclick: async () => {
              setMsg(msg, "");
              try {
                await api("/v1/staff/members/" + encodeURIComponent(data.member.id) + "/tier", { method: "POST", body: { auto: true } });
                await openMember(data.member.id);
                setMsg(memberDetailMsg, "Tier now follows the automatic rules.", "ok");
              } catch (e) {
                setMsg(msg, e.message, "error");
              }
            },
          })),
        msg));
    }

    box.append(memberDetailMsg);
    memberDetailMsg.textContent = "";
  }

  async function loadDevices() {
    const box = document.getElementById("device-list");
    clear(box);
    try {
      const res = await api("/v1/staff/devices");
      if (!res.devices.length) {
        box.append(el("p", { class: "muted small", text: "No paired devices." }));
        return;
      }
      for (const device of res.devices) {
        const row = el("div", { class: "device-row" },
          el("div", {},
            el("strong", { text: device.label }),
            el("div", { class: "muted small", text: device.kind + " / " + device.status + " / " + device.id })),
          canManage() && device.status !== "revoked"
            ? el("button", {
                class: "btn danger small", type: "button", text: "Revoke",
                onclick: async (event) => {
                  const button = event.currentTarget;
                  button.disabled = true;
                  try {
                    await api("/v1/staff/devices/" + encodeURIComponent(device.id) + "/revoke", { method: "POST", body: {} });
                    await loadDevices();
                  } catch (e) {
                    button.disabled = false;
                  }
                },
              })
            : null);
        box.append(row);
      }
    } catch (e) {
      box.append(el("p", { class: "msg error", text: e.message }));
    }
  }

  document.getElementById("staff-login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const msg = document.getElementById("staff-login-msg");
    setMsg(msg, "");
    const button = event.target.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await api("/v1/staff/login", {
        method: "POST",
        body: {
          handle: document.getElementById("staff-handle").value.trim(),
          password: document.getElementById("staff-password").value,
          totp: document.getElementById("staff-totp").value.trim(),
        },
      });
      staff = await EUC.staffRole();
      if (!staff) throw new Error("Could not start the staff session.");
      showConsole();
    } catch (e) {
      setMsg(msg, e.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("staff-signout").addEventListener("click", async () => {
    try { await api("/v1/auth/logout", { method: "POST", body: {} }); } catch (e) { /* ignore */ }
    staff = null;
    window.location.href = "/staff";
  });

  document.getElementById("member-search-form").addEventListener("submit", searchMembers);
  document.getElementById("load-devices").addEventListener("click", loadDevices);
  document.getElementById("pair-approve").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const msg = document.getElementById("pair-msg");
    setMsg(msg, "");
    const code = document.getElementById("pair-code").value.trim();
    if (!code) { setMsg(msg, "Enter the code shown on the computer.", "error"); return; }
    button.disabled = true;
    try {
      const res = await api("/v1/pair/approve", { method: "POST", body: { code } });
      setMsg(msg, res.label + " (" + res.kind + ") approved. The computer will finish setup in a few seconds.", "ok");
      document.getElementById("pair-code").value = "";
      await loadDevices();
    } catch (e) {
      setMsg(msg, e.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  (async () => {
    staff = await EUC.staffRole();
    if (staff) showConsole();
    else showLogin();
  })();
})();
