(function () {
  const { api, el, clear, formatMoney, formatDate, parseDollars, setMsg, kindLabel, formatPercent, statusPill } = EUC;

  const CARD_KIND_NAMES = { debit: "Emerald Card", credit: "Credit Card", credit_plus: "CashLine" };
  const CARD_COLORS = { debit: "green", credit: "blue", credit_plus: "gold" };

  let staff = null;
  let networkData = null;
  let tiers = [];
  let selectedMember = null;
  let memberDetailMsg = el("p", { class: "msg" });

  const canTell = () => staff && ["teller", "manager", "admin"].includes(staff.role);
  const canManage = () => staff && ["manager", "admin"].includes(staff.role);
  const canAudit = () => staff && ["auditor", "manager", "admin"].includes(staff.role);

  function memberLine(label, value) {
    return el("div", { class: "device-row" }, el("span", { class: "muted small", text: label }), el("strong", { text: value }));
  }

  async function loadTiers() {
    try {
      const res = await api("/v1/account-types");
      tiers = res.account_types;
      const tbody = document.querySelector("#staff-tiers tbody");
      clear(tbody);
      for (const tier of tiers) {
        tbody.append(el("tr", {},
          el("td", { text: tier.name }),
          el("td", { class: "num", text: formatMoney(tier.monthly_fee_cents) }),
          el("td", { class: "num", text: tier.savings_monthly_fee_cents > 0 ? formatMoney(tier.savings_monthly_fee_cents) : "Free" }),
          el("td", { class: "num", text: formatPercent(tier.checking_apr_bps) }),
          el("td", { class: "num", text: formatPercent(tier.savings_apr_bps) }),
          el("td", { class: "num", text: formatMoney(tier.transfer_limit_day_cents) }),
          el("td", { class: "num", text: formatMoney(tier.debit_daily_limit_cents) })));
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
    loadTypeRequests();
    loadCreditApplications();
    loadDeposits();
    loadLoans();
    loadTickets();
    loadNetwork();
    loadAuditActivity();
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

  function diskBox(card, res) {
    const colorName = res.color === "green" ? "Green" : res.color === "blue" ? "Blue" : "Gold";
    const data = JSON.stringify({ euc: 1, id: card.id, key: res.card_key, kind: card.kind, last4: card.last4, label: card.label });
    return el("div", { class: "disk-box" },
      el("h3", { text: colorName + " disk: " + CARD_KIND_NAMES[card.kind] }),
      el("p", { class: "small", text: "Write this file on a " + res.color + " floppy disk as disk/euc.card. The disk key shows only once. An old disk for this card stops working." }),
      el("pre", { class: "print-box", text: data }));
  }

  async function renderMember() {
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
        memberLine("Account type", data.tier ? data.tier.name : data.member.tier_id),
        memberLine("Status", data.member.status),
        memberLine("Email", data.member.email || "None"),
        memberLine("Credit score", String(data.member.credit_score)),
        memberLine("Debt limit override", data.member.debt_limit_override_cents ? formatMoney(data.member.debt_limit_override_cents) : "None (credit score limit applies)"),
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
        el("label", { text: "Account type" }),
        el("div", { class: "row" },
          el("div", { class: "field grow" }, tierSelect),
          el("button", {
            class: "btn small", type: "button", text: "Set account type",
            onclick: async (event) => {
              const button = event.currentTarget;
              setMsg(msg, "");
              button.disabled = true;
              try {
                await api("/v1/staff/members/" + encodeURIComponent(data.member.id) + "/tier", { method: "POST", body: { tier_id: tierSelect.value } });
                await openMember(data.member.id);
                setMsg(memberDetailMsg, "Account type updated.", "ok");
              } catch (e) {
                setMsg(msg, e.message, "error");
                button.disabled = false;
              }
            },
          })),
        msg));
    }

    if (canManage()) {
      const limitInput = el("input", { inputmode: "decimal", placeholder: "e.g. 50000.00", value: data.member.debt_limit_override_cents ? (data.member.debt_limit_override_cents / 100).toFixed(2) : "", style: "max-width: 180px;" });
      const limitNote = el("input", { placeholder: "Note for the member (optional)", maxlength: "300" });
      const msg = el("p", { class: "msg" });
      box.append(el("div", { class: "field" },
        el("label", { text: "Maximum debt override (based on credit score by default)" }),
        el("p", { class: "hint", text: "Leave empty to use the credit score limit. An override sets the personal debt limit and the business debt limit (twice the personal limit, capped at $100,000)." }),
        el("div", { class: "row" },
          el("div", { class: "field" }, limitInput),
          el("div", { class: "field grow" }, limitNote),
          el("button", {
            class: "btn small", type: "button", text: "Save debt limit",
            onclick: async (event) => {
              const button = event.currentTarget;
              setMsg(msg, "");
              let body = { note: limitNote.value.trim() };
              if (limitInput.value.trim()) {
                const cents = parseDollars(limitInput.value);
                if (cents === null || cents <= 0) { setMsg(msg, "Enter a valid limit like 50000.00, or leave it empty to clear the override.", "error"); return; }
                body.limit_cents = cents;
              } else {
                body.limit_cents = null;
              }
              button.disabled = true;
              try {
                const out = await api("/v1/staff/members/" + encodeURIComponent(data.member.id) + "/debt-limit", { method: "POST", body });
                await openMember(data.member.id);
                setMsg(memberDetailMsg, out.debt_limit_override ? "Debt limit override saved. Personal limit " + out.debt_limit + ", business limit " + out.business_debt_limit + "." : "Debt limit override cleared. The credit score limit applies again.", "ok");
              } catch (e) {
                setMsg(msg, e.message, "error");
                button.disabled = false;
              }
            },
          })),
        msg));
    }

    const cardsBox = el("div", { class: "field" });
    cardsBox.append(el("label", { text: "Cards and disks" }));
    const cardsList = el("div", { class: "entry-list" });
    cardsBox.append(cardsList);
    box.append(cardsBox);
    try {
      const res = await api("/v1/staff/members/" + encodeURIComponent(data.member.id) + "/cards");
      if (!res.cards.length) cardsList.append(el("p", { class: "muted small", text: "No cards for this member." }));
      for (const c of res.cards) {
        const row = el("div", { class: "history-row" },
          el("div", { class: "what" }, CARD_KIND_NAMES[c.kind] + " - " + (c.label || "") + " ...." + c.last4, " ", statusPill(c.status)),
          el("div", { class: "meta", text: c.id + " / " + CARD_COLORS[c.kind] + " disk / expires " + c.expiry }));
        if (canTell() && c.status !== "cancelled") {
          const holder = el("div");
          row.append(el("div", { class: "row", style: "margin-top: 6px;" }, el("button", {
            class: "btn ghost small", type: "button", text: "Write card disk",
            onclick: async () => {
              try {
                const disk = await api("/v1/staff/cards/" + encodeURIComponent(c.id) + "/disk", { method: "POST", body: {} });
                clear(holder);
                holder.append(diskBox(c, disk));
              } catch (e) { setMsg(memberDetailMsg, e.message, "error"); }
            },
          })), holder);
        }
        cardsList.append(row);
      }
    } catch (e) {
      cardsList.append(el("p", { class: "msg error", text: e.message }));
    }

    box.append(memberDetailMsg);
    memberDetailMsg.textContent = "";
  }

  async function loadTypeRequests() {
    const box = document.getElementById("type-requests");
    const msg = document.getElementById("type-requests-msg");
    clear(box);
    try {
      const status = document.getElementById("type-requests-status").value;
      const res = await api("/v1/staff/account-type-requests" + (status ? "?status=" + encodeURIComponent(status) : ""));
      if (!res.requests.length) {
        box.append(el("p", { class: "muted small", text: "No account type requests." }));
        return;
      }
      for (const r of res.requests) {
        const row = el("div", { class: "history-row" },
          el("div", { class: "what" }, "@" + (r.handle || r.member_id) + " asks for " + (r.type_name || r.requested_type_id), " ", statusPill(r.status)),
          el("div", { class: "meta", text: r.id + " / " + formatDate(r.created_at) + (r.staff_note ? " / Note: " + r.staff_note : "") }));
        if (r.status === "pending" && canTell()) {
          row.append(el("div", { class: "row", style: "margin-top: 6px;" },
            el("button", {
              class: "btn small", type: "button", text: "Approve",
              onclick: async () => {
                const note = window.prompt("Note for the member (optional):", "");
                if (note === null) return;
                setMsg(msg, "");
                try { await api("/v1/staff/account-type-requests/" + encodeURIComponent(r.id) + "/decide", { method: "POST", body: { approve: true, note } }); setMsg(msg, "Request approved.", "ok"); await loadTypeRequests(); } catch (e) { setMsg(msg, e.message, "error"); }
              },
            }),
            el("button", {
              class: "btn danger small", type: "button", text: "Decline",
              onclick: async () => {
                const note = window.prompt("Reason for the member (optional):", "");
                if (note === null) return;
                setMsg(msg, "");
                try { await api("/v1/staff/account-type-requests/" + encodeURIComponent(r.id) + "/decide", { method: "POST", body: { approve: false, note } }); setMsg(msg, "Request declined.", "ok"); await loadTypeRequests(); } catch (e) { setMsg(msg, e.message, "error"); }
              },
            })));
        }
        box.append(row);
      }
    } catch (e) {
      setMsg(msg, e.message, "error");
    }
  }

  async function loadCreditApplications() {
    const box = document.getElementById("credit-apps");
    const msg = document.getElementById("credit-apps-msg");
    clear(box);
    try {
      const status = document.getElementById("credit-apps-status").value;
      const res = await api("/v1/staff/credit/applications" + (status ? "?status=" + encodeURIComponent(status) : ""));
      if (!res.applications.length) {
        box.append(el("p", { class: "muted small", text: "No credit applications." }));
        return;
      }
      for (const app of res.applications) {
        const applicant = app.product === "business_cashline" ? (app.corporation_name || app.corporation_id || "Corporation") + " / @" + (app.applying_handle || "officer") : "@" + (app.handle || app.member_id);
        const row = el("div", { class: "history-row" },
          el("div", { class: "what" }, applicant + " - " + app.product_name + " - asked for " + app.requested_limit, " ", statusPill(app.status)),
          el("div", { class: "meta", text: app.id + " / " + formatDate(app.created_at) + (app.approved_limit ? " / Offered or approved: " + app.approved_limit : "") + (app.staff_note ? " / Note: " + app.staff_note : "") }));
        if (app.status === "pending" && canTell()) {
          const limitInput = el("input", { inputmode: "decimal", placeholder: "Lower limit (optional)", style: "max-width: 180px;" });
          const noteInput = el("input", { placeholder: "Note (optional)", maxlength: "200" });
          const decide = async (action) => {
            setMsg(msg, "");
            const body = { action, note: noteInput.value.trim() };
            if (action === "approve" && limitInput.value.trim()) {
              const cents = parseDollars(limitInput.value);
              if (cents === null || cents <= 0) { setMsg(msg, "Enter a lower limit like 1000.00, or leave it empty to approve the full request.", "error"); return; }
              body.limit_cents = cents;
            }
            try {
              const result = await api("/v1/staff/credit/applications/" + encodeURIComponent(app.id) + "/decide", { method: "POST", body });
              setMsg(msg, result.status === "offered" ? "Lower limit offered to the member." : result.status === "approved" ? "Credit approved." : "Application declined.", "ok");
              await loadCreditApplications();
            } catch (e) {
              setMsg(msg, e.message, "error");
            }
          };
          row.append(el("div", { class: "row", style: "margin-top: 6px;" },
            limitInput, noteInput,
            el("button", { class: "btn small", type: "button", text: "Approve", onclick: () => decide("approve") }),
            el("button", { class: "btn danger small", type: "button", text: "Decline", onclick: () => decide("decline") })));
        }
        box.append(row);
      }
    } catch (e) {
      setMsg(msg, e.message, "error");
    }
  }

  async function loadDeposits() {
    const box = document.getElementById("deposits-list");
    const msg = document.getElementById("deposits-msg");
    clear(box);
    try {
      const status = document.getElementById("deposits-status").value;
      const res = await api("/v1/staff/deposits" + (status ? "?status=" + encodeURIComponent(status) : ""));
      if (!res.deposits.length) {
        box.append(el("p", { class: "muted small", text: "No term deposits." }));
        return;
      }
      const rows = el("tbody");
      for (const d of res.deposits) {
        const cert = d.certificate_requested_at
          ? el("a", { class: "btn ghost small", href: "/v1/staff/deposits/" + encodeURIComponent(d.id) + "/certificate.pdf", text: "Print certificate (PDF)" })
          : el("span", { class: "muted small", text: "No certificate ordered" });
        rows.append(el("tr", {},
          el("td", {}, "@" + (d.handle || d.member_id), el("div", { class: "muted small", text: d.id })),
          el("td", {}, d.term_label, el("div", { class: "muted small", text: d.apr_percent + " APR" })),
          el("td", { class: "num", text: d.principal }),
          el("td", { text: d.maturity_date }),
          el("td", {}, statusPill(d.status)),
          el("td", { class: "num", text: d.status === "active" ? d.early_return : d.paid }),
          el("td", { text: d.status === "active" ? "Days left " + d.days_left : (d.penalty_cents > 0 ? "Penalty " + formatMoney(d.penalty_cents) : "No penalty") }),
          el("td", {}, cert)));
      }
      box.append(el("div", { class: "table-wrap" }, el("table", {},
        el("thead", {}, el("tr", {}, el("th", { text: "Member" }), el("th", { text: "Term" }), el("th", { class: "num", text: "Principal" }), el("th", { text: "Matures" }), el("th", { text: "Status" }), el("th", { class: "num", text: "Paid or early payout" }), el("th", { text: "Early penalty" }), el("th", { text: "Certificate" }))), rows)));
      setMsg(msg, "");
    } catch (e) {
      setMsg(msg, e.message, "error");
    }
  }

  async function loadLoans() {
    const box = document.getElementById("loans-list");
    const msg = document.getElementById("loans-msg");
    clear(box);
    try {
      const status = document.getElementById("loans-status").value;
      const res = await api("/v1/staff/loans" + (status ? "?status=" + encodeURIComponent(status) : ""));
      if (!res.loans.length) {
        box.append(el("p", { class: "muted small", text: "No loans." }));
        return;
      }
      const rows = el("tbody");
      for (const l of res.loans) {
        const borrower = l.product === "business"
          ? el("td", {}, l.corporation_name || l.corporation_id, el("div", { class: "muted small", text: "@" + (l.applying_handle || "unknown") + " / business / " + l.id }))
          : el("td", {}, "@" + (l.handle || l.member_id), el("div", { class: "muted small", text: "personal / " + l.id }));
        rows.append(el("tr", {},
          borrower,
          el("td", { class: "num", text: l.principal }),
          el("td", { class: "num", text: l.balance_left }),
          el("td", {}, l.apr_percent, el("div", { class: "muted small", text: l.term_months + " months" })),
          el("td", { class: "num", text: l.monthly_payment }),
          el("td", { text: l.next_due_date || "None" }),
          el("td", {}, statusPill(l.status), l.missed_payments > 0 ? el("div", { class: "muted small", text: l.missed_payments + " missed" }) : null),
          el("td", {}, el("button", { class: "btn small", type: "button", text: "Open", onclick: () => openLoanDetail(l.id) }))));
      }
      box.append(el("div", { class: "table-wrap" }, el("table", {},
        el("thead", {}, el("tr", {}, el("th", { text: "Borrower" }), el("th", { class: "num", text: "Approved" }), el("th", { class: "num", text: "Balance" }), el("th", { text: "APR / Term" }), el("th", { class: "num", text: "Monthly" }), el("th", { text: "Next due" }), el("th", { text: "Status" }), el("th", { text: "" }))), rows)));
      setMsg(msg, "");
    } catch (e) {
      setMsg(msg, e.message, "error");
    }
  }

  async function openLoanDetail(id) {
    const box = document.getElementById("loan-detail");
    const msg = document.getElementById("loans-msg");
    clear(box);
    try {
      const res = await api("/v1/staff/loans/" + encodeURIComponent(id));
      const l = res.loan;
      const isBusiness = l.product === "business";
      const borrowerName = isBusiness ? (l.corporation_name || l.corporation_id) + " (@" + (l.applying_handle || "unknown") + ")" : "@" + (l.handle || l.member_id);
      const panel = el("section", { class: "notice" },
        el("div", { class: "summary", style: "margin-bottom: 8px;" },
          el("h3", {}, borrowerName + " / " + l.id + " ", statusPill(l.status)),
          el("button", { class: "btn ghost small", type: "button", text: "Close detail", onclick: () => clear(box) })),
        el("div", { class: "quickfacts" },
          el("span", {}, el("strong", { text: String(res.credit_score) }), isBusiness ? "Applying officer score" : "Credit score"),
          el("span", {}, el("strong", { text: l.principal }), "Approved amount"),
          el("span", {}, el("strong", { text: l.balance_left }), "Balance left"),
          el("span", {}, el("strong", { text: l.apr_percent }), "APR / " + l.term_months + " months"),
          el("span", {}, el("strong", { text: l.monthly_payment }), "Monthly payment"),
          el("span", {}, el("strong", { text: l.payoff }), "Full payoff today"),
          el("span", {}, el("strong", { text: l.accrued_interest }), "Accrued interest"),
          el("span", {}, el("strong", { text: l.fees }), "Fees owed"),
          el("span", {}, el("strong", { text: String(l.on_time_payments) }), "On-time"),
          el("span", {}, el("strong", { text: String(l.missed_payments) }), "Missed")),
        el("p", { class: "small", text: l.product_name + " / Purpose: " + l.purpose + " / Payout: " + l.payout_method_label + (isBusiness ? " / Applying officer: @" + (l.applying_handle || "unknown") : "") + " / Opened " + formatDate(l.opened_at) + (l.next_due_date ? " / Next due " + l.next_due_date : "") + (l.staff_note ? " / Staff note: " + l.staff_note : "") + (l.plan_note ? " / Payment plan: " + l.plan_note : "") + (isBusiness && l.payments_paused_this_year ? " / Paused " + l.payments_paused_this_year + " month(s) in " + l.pause_year : "") + " / " + (isBusiness ? "Officer status: " : "Member status: ") + (res.member_status || "unknown") + (isBusiness ? " / Corporation status: " + (res.corporation_status || "unknown") + (res.corporation_flagged ? " (flagged)" : "") : "") + "." }));
      const detailMsg = el("p", { class: "msg", role: "status" });
      const refreshAll = async (text) => { await loadLoans(); await openLoanDetail(id); setMsg(msg, text, "ok"); };
      if (canTell()) {
        if (l.status === "pending_review") {
          const amountInput = el("input", { inputmode: "decimal", value: (l.principal_cents / 100).toFixed(2), style: "max-width: 160px;" });
          const noteInput = el("input", { placeholder: "Decision note (optional)", maxlength: "300" });
          panel.append(el("h3", { style: "margin-top: 10px;", text: "Decide this request" }),
            el("p", { class: "hint", text: "Approve the requested amount or a lower amount within the debt limit. A lower amount must be at least $100. Decline with an optional note for the borrower." }),
            el("div", { class: "row" },
              el("div", { class: "field" }, el("label", { text: "Approve amount (dollars)" }), amountInput),
              el("div", { class: "field grow" }, el("label", { text: "Note" }), noteInput),
              el("button", { class: "btn small", type: "button", text: "Approve", onclick: async () => {
                setMsg(detailMsg, "");
                const cents = parseDollars(amountInput.value);
                if (cents === null || cents <= 0) { setMsg(detailMsg, "Enter an amount like 500.00.", "error"); return; }
                try { await api("/v1/staff/loans/" + encodeURIComponent(id) + "/decide", { method: "POST", body: { action: "approve", amount_cents: cents, note: noteInput.value.trim() } }); await refreshAll("Loan " + id + " approved."); } catch (e) { setMsg(detailMsg, e.message, "error"); }
              } }),
              el("button", { class: "btn danger small", type: "button", text: "Decline", onclick: async () => {
                if (!window.confirm("Decline loan request " + id + "?")) return;
                setMsg(detailMsg, "");
                try { await api("/v1/staff/loans/" + encodeURIComponent(id) + "/decide", { method: "POST", body: { action: "decline", note: noteInput.value.trim() } }); await refreshAll("Loan " + id + " declined."); } catch (e) { setMsg(detailMsg, e.message, "error"); }
              } })));
        }
        if (l.status === "active") {
          const openAccounts = res.accounts.filter((a) => ["checking", "savings"].includes(a.kind) && a.status === "open");
          const fromSelect = el("select", {});
          for (const a of openAccounts) fromSelect.append(el("option", { value: a.id, text: (a.kind === "savings" ? "Savings" : "Checking") + " / " + a.id + " (" + a.balance + ")" }));
          const payInput = el("input", { inputmode: "decimal", value: (l.payment_cents / 100).toFixed(2), style: "max-width: 150px;" });
          const planInput = el("input", { inputmode: "decimal", value: (l.payment_cents / 100).toFixed(2), style: "max-width: 150px;" });
          panel.append(el("h3", { style: "margin-top: 10px;", text: "Take a payment" }),
            openAccounts.length ? el("div", { class: "row" },
              el("div", { class: "field" }, el("label", { text: "From account" }), fromSelect),
              el("div", { class: "field" }, el("label", { text: "Amount (dollars)" }), payInput),
              el("button", { class: "btn small", type: "button", text: "Take payment", onclick: async () => {
                setMsg(detailMsg, "");
                const cents = parseDollars(payInput.value);
                if (cents === null || cents <= 0) { setMsg(detailMsg, "Enter an amount like 50.00.", "error"); return; }
                try { const out = await api("/v1/staff/loans/" + encodeURIComponent(id) + "/payments", { method: "POST", body: { from_account: fromSelect.value, amount_cents: cents } }); await refreshAll("Payment received. Balance left " + out.loan.balance_left + "."); } catch (e) { setMsg(detailMsg, e.message, "error"); }
              } })) : el("p", { class: "hint", text: "No open checking or savings account for this member." }),
            el("h3", { style: "margin-top: 10px;", text: "Set a payment plan" }),
            el("div", { class: "row" },
              el("div", { class: "field" }, el("label", { text: "Monthly payment (dollars)" }), planInput),
              el("button", { class: "btn ghost small", type: "button", text: "Save payment plan", onclick: async () => {
                setMsg(detailMsg, "");
                const cents = parseDollars(planInput.value);
                if (cents === null || cents <= 0) { setMsg(detailMsg, "Enter an amount like 25.00.", "error"); return; }
                try { const out = await api("/v1/staff/loans/" + encodeURIComponent(id) + "/payment-plan", { method: "POST", body: { payment_cents: cents, note: "Changed by staff" } }); await refreshAll("Payment plan saved. " + out.remaining_payments + " payments left, last due " + (out.final_due_date || "not set") + "."); } catch (e) { setMsg(detailMsg, e.message, "error"); }
              } })));
          if (isBusiness) {
            const pauseSelect = el("select", {}, el("option", { value: "1", text: "1 month" }), el("option", { value: "2", text: "2 months" }));
            const pauseNote = el("input", { placeholder: "Pause note (optional)", maxlength: "300" });
            panel.append(el("h3", { style: "margin-top: 10px;", text: "Pause payments" }),
              el("p", { class: "hint", text: "Move every remaining payment date later by 1 or 2 months. A business loan can pause at most 2 months in one calendar year. Paused this year: " + l.payments_paused_this_year + (l.pause_year ? " in " + l.pause_year : "") + "." }),
              el("div", { class: "row" },
                el("div", { class: "field" }, el("label", { text: "Pause length" }), pauseSelect),
                el("div", { class: "field grow" }, el("label", { text: "Note" }), pauseNote),
                el("button", { class: "btn ghost small", type: "button", text: "Pause payments", onclick: async () => {
                  setMsg(detailMsg, "");
                  try { const out = await api("/v1/staff/loans/" + encodeURIComponent(id) + "/pause", { method: "POST", body: { months: Number(pauseSelect.value), note: pauseNote.value.trim() } }); await refreshAll("Payments paused. Next due date " + (out.next_due_date || "not set") + "."); } catch (e) { setMsg(detailMsg, e.message, "error"); }
                } })));
          }
        }
        if (l.status === "defaulted") {
          const fixInput = el("input", { inputmode: "decimal", value: (l.payment_cents / 100).toFixed(2), style: "max-width: 150px;" });
          panel.append(el("h3", { style: "margin-top: 10px;", text: "Change the payment plan" }),
            el("p", { class: "hint", text: "Set a new monthly payment. The remaining schedule is rebuilt from the next due date to the final payment. The payment must cover the monthly interest." }),
            el("div", { class: "row" },
              el("div", { class: "field" }, el("label", { text: "Monthly payment (dollars)" }), fixInput),
              el("button", { class: "btn ghost small", type: "button", text: "Save payment plan", onclick: async () => {
                setMsg(detailMsg, "");
                const cents = parseDollars(fixInput.value);
                if (cents === null || cents <= 0) { setMsg(detailMsg, "Enter an amount like 25.00.", "error"); return; }
                try { const out = await api("/v1/staff/loans/" + encodeURIComponent(id) + "/payment-plan", { method: "POST", body: { payment_cents: cents, note: "Changed by staff" } }); await refreshAll("Payment plan saved. " + out.remaining_payments + " payments left, last due " + (out.final_due_date || "not set") + "."); } catch (e) { setMsg(detailMsg, e.message, "error"); }
              } })),
            el("h3", { style: "margin-top: 10px;", text: "Default review" }),
            el("p", { class: "hint", text: isBusiness ? "Clear the default after staff review. This returns the loan to active, removes the corporation flag and opens the Treasury Account. Officers' personal accounts were not frozen. The next missed payment can put the loan in default again." : "Clear the default after staff review. This returns the loan to active and opens the member checking and savings accounts. The next missed payment can put the loan in default again." }),
            el("button", { class: "btn danger small", type: "button", text: isBusiness ? "Clear default and reopen Treasury Account" : "Clear default and reopen accounts", onclick: async () => {
              if (!window.confirm("Clear the default on loan " + id + (isBusiness ? " and reopen the Treasury Account?" : " and reopen the member accounts?"))) return;
              setMsg(detailMsg, "");
              try { await api("/v1/staff/loans/" + encodeURIComponent(id) + "/clear-default", { method: "POST", body: { note: "Reviewed by staff" } }); await refreshAll("Default cleared. Loan " + id + " is active again."); } catch (e) { setMsg(detailMsg, e.message, "error"); }
            } }));
        }
        const noteInput = el("input", { placeholder: "Internal staff note", maxlength: "500" });
        panel.append(el("h3", { style: "margin-top: 10px;", text: "Staff note" }),
          el("div", { class: "row" },
            el("div", { class: "field grow" }, noteInput),
            el("button", { class: "btn ghost small", type: "button", text: "Save note", onclick: async () => {
              setMsg(detailMsg, "");
              try { await api("/v1/staff/loans/" + encodeURIComponent(id) + "/note", { method: "POST", body: { note: noteInput.value.trim() } }); await refreshAll("Staff note saved."); } catch (e) { setMsg(detailMsg, e.message, "error"); }
            } })));
      }
      if (l.schedule.length) {
        const rows = el("tbody");
        for (const s of l.schedule) {
          rows.append(el("tr", {},
            el("td", { text: s.due_date }),
            el("td", { class: "num", text: s.payment }),
            el("td", { class: "num", text: formatMoney(s.principal_paid_cents) }),
            el("td", { class: "num", text: formatMoney(s.interest_paid_cents) }),
            el("td", { class: "num", text: formatMoney(s.fee_paid_cents) }),
            el("td", {}, statusPill(s.status))));
        }
        panel.append(el("h3", { style: "margin-top: 10px;", text: "Payment schedule" }),
          el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Due date" }), el("th", { class: "num", text: "Payment" }), el("th", { class: "num", text: "Principal" }), el("th", { class: "num", text: "Interest" }), el("th", { class: "num", text: "Fees" }), el("th", { text: "Status" }))), rows)));
      }
      if (l.payments.length) {
        const rows = el("tbody");
        for (const p of l.payments) {
          rows.append(el("tr", {},
            el("td", { text: formatDate(p.created_at) }),
            el("td", {}, p.kind.replace(/_/g, " ")),
            el("td", { class: "num", text: p.amount }),
            el("td", { class: "num", text: formatMoney(p.principal_cents) }),
            el("td", { class: "num", text: formatMoney(p.interest_cents) }),
            el("td", { class: "num", text: formatMoney(p.fee_cents) })));
        }
        panel.append(el("h3", { style: "margin-top: 10px;", text: "Payments" }),
          el("div", { class: "table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Date" }), el("th", { text: "Kind" }), el("th", { class: "num", text: "Amount" }), el("th", { class: "num", text: "Principal" }), el("th", { class: "num", text: "Interest" }), el("th", { class: "num", text: "Fees" }))), rows)));
      }
      panel.append(detailMsg);
      box.append(panel);
    } catch (e) {
      setMsg(msg, e.message, "error");
    }
  }

  async function openTicket(id) {
    const box = document.getElementById("ticket-detail");
    const msg = document.getElementById("tickets-msg");
    clear(box);
    try {
      const res = await api("/v1/staff/support/tickets/" + encodeURIComponent(id));
      const messages = el("div", { class: "ticket-messages" });
      for (const m of res.messages) {
        messages.append(el("div", { class: "ticket-msg " + (m.author_type === "staff" ? "staff" : "member") },
          el("div", { class: "meta", text: (m.author_type === "staff" ? "HelpDesk" : "@" + (m.author_handle || res.ticket.handle || "member")) + " / " + formatDate(m.created_at) }),
          el("div", { text: m.body })));
      }
      const panel = el("div", { class: "notice" },
        el("h3", {}, "@" + (res.ticket.handle || res.ticket.member_id) + " / " + res.ticket.subject + " ", statusPill(res.ticket.status), res.ticket.priority ? el("span", { class: "pill warn", text: "priority", style: "margin-left: 6px;" }) : null),
        el("div", { class: "meta small muted", text: res.ticket.id + " / " + res.ticket.category }),
        messages);
      if (res.ticket.status !== "closed" && canTell()) {
        const replyInput = el("textarea", { maxlength: "4000", placeholder: "Reply to the member" });
        const replyMsg = el("p", { class: "msg" });
        const send = async (close) => {
          setMsg(replyMsg, "");
          try {
            await api("/v1/staff/support/tickets/" + encodeURIComponent(id) + "/messages", { method: "POST", body: { message: replyInput.value, close } });
            await loadTickets();
            await openTicket(id);
          } catch (e) {
            setMsg(replyMsg, e.message, "error");
          }
        };
        panel.append(
          el("div", { class: "field" }, el("label", { text: "Reply" }), replyInput),
          el("div", { class: "row", style: "margin-top: 8px;" },
            el("button", { class: "btn small", type: "button", text: "Send reply", onclick: () => send(false) }),
            el("button", { class: "btn ghost small", type: "button", text: "Send and close", onclick: () => send(true) }),
            el("button", {
              class: "btn danger small", type: "button", text: "Close without reply",
              onclick: async () => { try { await api("/v1/staff/support/tickets/" + encodeURIComponent(id) + "/close", { method: "POST", body: {} }); await loadTickets(); await openTicket(id); } catch (e) { setMsg(msg, e.message, "error"); } },
            })),
          replyMsg);
      }
      box.append(panel);
    } catch (e) {
      setMsg(msg, e.message, "error");
    }
  }

  async function loadTickets() {
    const box = document.getElementById("ticket-list");
    const msg = document.getElementById("tickets-msg");
    clear(box);
    try {
      const status = document.getElementById("tickets-status").value;
      const res = await api("/v1/staff/support/tickets" + (status ? "?status=" + encodeURIComponent(status) : ""));
      if (!res.tickets.length) {
        box.append(el("p", { class: "muted small", text: "No HelpDesk tickets." }));
        return;
      }
      for (const t of res.tickets) {
        box.append(el("div", { class: "history-row" },
          el("div", { class: "what" }, "@" + (t.handle || t.member_id) + " / " + t.subject, " ", statusPill(t.status), t.priority ? el("span", { class: "pill warn", text: "priority", style: "margin-left: 6px;" }) : null),
          el("div", { class: "meta", text: t.id + " / " + t.category + " / updated " + formatDate(t.updated_at) }),
          el("div", { class: "row", style: "margin-top: 6px;" }, el("button", { class: "btn ghost small", type: "button", text: "Open ticket", onclick: () => openTicket(t.id) }))));
      }
    } catch (e) {
      setMsg(msg, e.message, "error");
    }
  }

  async function loadNetwork() {
    const listBox = document.getElementById("network-list");
    const alertsBox = document.getElementById("network-alerts");
    const msg = document.getElementById("network-msg");
    const deviceSelect = document.getElementById("message-device");
    clear(listBox);
    clear(alertsBox);
    try {
      const res = await api("/v1/staff/network");
      networkData = res;
      const versionLine = document.getElementById("network-version");
      if (versionLine) versionLine.textContent = "Core version " + res.core_version + ". " + res.devices.length + " paired computers. " + res.alerts.length + " open alerts.";
      const noticeInput = document.getElementById("notice-text");
      if (noticeInput && document.activeElement !== noticeInput) noticeInput.value = res.notice_of_day || "";
      if (deviceSelect) {
        const current = deviceSelect.value;
        clear(deviceSelect);
        deviceSelect.append(el("option", { value: "", text: "Pick a computer below" }));
        for (const device of res.devices) {
          if (device.status === "revoked") continue;
          deviceSelect.append(el("option", { value: device.id, text: (device.label || device.id) + " (" + device.kind + ")" }));
        }
        if (current) deviceSelect.value = current;
      }
      if (!res.alerts.length) alertsBox.append(el("p", { class: "muted small", text: "No open alerts." }));
      for (const a of res.alerts) {
        const row = el("div", { class: "history-row" },
          el("div", { class: "what" }, a.title, " ", el("span", { class: "pill warn", text: a.severity })),
          el("div", { class: "meta", text: a.body + " / " + formatDate(a.created_at) + (a.handle ? " / @" + a.handle : "") }));
        const actions = el("div", { class: "row", style: "margin-top: 6px;" });
        if (a.account_id && canTell()) {
          actions.append(el("button", { class: "btn danger small", type: "button", text: "Freeze account", onclick: async () => { try { await api("/v1/staff/accounts/" + encodeURIComponent(a.account_id) + "/status", { method: "POST", body: { status: "frozen" } }); setMsg(msg, "Account " + a.account_id + " is frozen.", "ok"); await loadNetwork(); } catch (e) { setMsg(msg, e.message, "error"); } } }));
        }
        if (a.card_id && canTell()) {
          actions.append(el("button", { class: "btn danger small", type: "button", text: "Freeze card", onclick: async () => { try { await api("/v1/staff/cards/" + encodeURIComponent(a.card_id) + "/freeze", { method: "POST", body: { frozen: true } }); setMsg(msg, "Card " + a.card_id + " is frozen.", "ok"); await loadNetwork(); } catch (e) { setMsg(msg, e.message, "error"); } } }));
        }
        if (a.member_id && canTell()) {
          actions.append(el("button", { class: "btn ghost small", type: "button", text: "Open member", onclick: () => openMember(a.member_id) }));
        }
        if (canManage()) {
          actions.append(el("button", { class: "btn ghost small", type: "button", text: "Resolve", onclick: async () => { try { await api("/v1/staff/alerts/" + encodeURIComponent(a.id) + "/resolve", { method: "POST", body: {} }); await loadNetwork(); } catch (e) { setMsg(msg, e.message, "error"); } } }));
        }
        if (actions.children.length) row.append(actions);
        alertsBox.append(row);
      }
      if (!res.devices.length) listBox.append(el("p", { class: "muted small", text: "No bank computers yet." }));
      for (const device of res.devices) {
        const st = device.self_test;
        const active = device.status === "active";
        const outdated = active && (device.app_version || "") !== res.core_version;
        const name = device.label || device.id;
        const ownerText = device.owner_type === "corporation" ? (device.kind === "vending" ? "Vending machine for " : "POS for ") + (device.corporation_name || device.owner_id || "business") : device.owner_type === "member" ? "old member POS: link to a business account again" : "";
        const testText = st
          ? (st.ok ? "Self-test ok" : "SELF-TEST FAILED: " + (st.note || "a hardware check failed")) + " (printer " + (st.printer ? "yes" : "no") + ", disk drive " + (st.drive ? "yes" : "no") + ", monitor " + (st.monitor ? "yes" : "no") + ")"
          : "No self-test yet";
        const row = el("div", { class: "history-row" },
          el("div", { class: "what" }, name + " ", statusPill(device.status),
            device.suspended ? el("span", { class: "pill warn", text: "suspended", style: "margin-left: 6px;" }) : null,
            device.rekey_requested ? el("span", { class: "pill warn", text: "pair again pending", style: "margin-left: 6px;" }) : null,
            outdated ? el("span", { class: "pill warn", text: "update available", style: "margin-left: 6px;" }) : null,
            active && device.update_requested ? el("span", { class: "pill", text: "update queued", style: "margin-left: 6px;" }) : null,
            ownerText ? el("span", { class: "pill", text: ownerText, style: "margin-left: 6px;" }) : null),
          el("div", { class: "meta", text: device.kind + " / " + device.id + " / location: " + (device.location || "not set") + " / version: " + (device.app_version || "unknown") + " / Core: " + res.core_version }),
          el("div", { class: "meta", text: "Last seen: " + (device.last_seen_at ? formatDate(device.last_seen_at) : "never") + " / " + testText + (device.self_test_at ? " / tested " + formatDate(device.self_test_at) : "") }));
        const actions = el("div", { class: "row", style: "margin-top: 6px;" });
        if (canManage() && active) {
          if (!device.suspended && outdated) {
            actions.append(el("button", {
              class: "btn small", type: "button", text: "Update now",
              onclick: async () => {
                try {
                  const r = await api("/v1/staff/devices/" + encodeURIComponent(device.id) + "/update", { method: "POST", body: { action: "install" } });
                  setMsg(msg, r.queued ? "Update to " + r.core_version + " queued for " + name + ". It installs at the next contact." : name + " already runs the current version.", "ok");
                  await loadNetwork();
                } catch (e) { setMsg(msg, e.message, "error"); }
              },
            }));
          }
          actions.append(el("button", {
            class: device.suspended ? "btn small" : "btn danger small", type: "button", text: device.suspended ? "Turn on again" : "Suspend",
            onclick: async () => {
              if (!device.suspended && !window.confirm("Suspend " + name + "? It stops working until you turn it on again.")) return;
              try {
                await api("/v1/staff/devices/" + encodeURIComponent(device.id) + "/suspend", { method: "POST", body: { suspended: !device.suspended } });
                setMsg(msg, device.suspended ? name + " is on again at its next contact." : name + " is suspended. It stops working at its next contact.", "ok");
                await loadNetwork();
              } catch (e) { setMsg(msg, e.message, "error"); }
            },
          }));
          if (!device.suspended) {
            actions.append(el("button", { class: "btn small", type: "button", text: "Pair again", onclick: async () => { try { await api("/v1/staff/devices/" + encodeURIComponent(device.id) + "/rekey", { method: "POST", body: {} }); setMsg(msg, "The computer gets a new key at its next contact.", "ok"); await loadNetwork(); } catch (e) { setMsg(msg, e.message, "error"); } } }));
          }
        }
        if (canManage() && device.status !== "revoked") {
          actions.append(el("button", { class: "btn danger small", type: "button", text: "Revoke", onclick: async () => { if (!window.confirm("Revoke this computer? Its key stops working.")) return; try { await api("/v1/staff/devices/" + encodeURIComponent(device.id) + "/revoke", { method: "POST", body: {} }); await loadNetwork(); } catch (e) { setMsg(msg, e.message, "error"); } } }));
        }
        if (actions.children.length) row.append(actions);
        listBox.append(row);
      }
    } catch (e) {
      setMsg(msg, e.message, "error");
    }
  }

  async function loadAuditActivity() {
    const box = document.getElementById("audit-activity");
    const msg = document.getElementById("audit-activity-msg");
    clear(box);
    try {
      const source = document.getElementById("audit-activity-source").value;
      const res = await api("/v1/staff/audit/activity" + (source ? "?source=" + encodeURIComponent(source) : ""));
      if (!res.events.length) {
        box.append(el("p", { class: "muted small", text: "No activity yet." }));
        return;
      }
      for (const ev of res.events) {
        box.append(el("div", { class: "history-row" },
          el("div", { class: "what" }, ev.title, el("span", { class: "pill" + (ev.source === "game" ? " warn" : ""), text: ev.source === "game" ? "in game" : "web", style: "margin-left: 6px;" })),
          el("div", { class: "meta", text: (ev.body ? ev.body + " / " : "") + formatDate(ev.created_at) })));
      }
    } catch (e) {
      setMsg(msg, e.message, "error");
    }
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
  document.getElementById("network-refresh").addEventListener("click", loadNetwork);
  document.getElementById("network-check-updates").addEventListener("click", async () => {
    const msg = document.getElementById("network-msg");
    setMsg(msg, "");
    await loadNetwork();
    if (!networkData) return;
    const behind = networkData.devices.filter((d) => d.status === "active" && (d.app_version || "") !== networkData.core_version);
    if (!behind.length) {
      setMsg(msg, "All active computers run Core version " + networkData.core_version + ".", "ok");
    } else {
      setMsg(msg, behind.length + " of " + networkData.devices.filter((d) => d.status === "active").length + " active computers need Core version " + networkData.core_version + ": " + behind.map((d) => d.label || d.id).join(", ") + ".", "ok");
    }
  });
  document.getElementById("network-update-all").addEventListener("click", async () => {
    const msg = document.getElementById("network-msg");
    setMsg(msg, "");
    if (!window.confirm("Queue an update for every active computer that runs an old version?")) return;
    try {
      const res = await api("/v1/staff/devices/update-all", { method: "POST", body: {} });
      setMsg(msg, res.queued > 0 ? "Update to " + res.core_version + " queued for " + res.queued + " computers. Each one installs it at its next contact." : "Every active computer already runs Core version " + res.core_version + ".", "ok");
      await loadNetwork();
    } catch (e) {
      setMsg(msg, e.message, "error");
    }
  });
  document.getElementById("audit-activity-refresh").addEventListener("click", loadAuditActivity);
  document.getElementById("audit-activity-source").addEventListener("change", loadAuditActivity);
  document.getElementById("notice-save").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const msg = document.getElementById("notice-msg");
    setMsg(msg, "");
    button.disabled = true;
    try {
      const res = await api("/v1/staff/notice", { method: "POST", body: { text: document.getElementById("notice-text").value } });
      setMsg(msg, res.notice_of_day ? "Notice saved. Game computers show it at their next contact." : "Notice cleared.", "ok");
      await loadNetwork();
    } catch (e) {
      setMsg(msg, e.message, "error");
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById("message-send").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const msg = document.getElementById("message-msg");
    setMsg(msg, "");
    const text = document.getElementById("message-text").value.trim();
    const deviceId = document.getElementById("message-device").value;
    const kind = document.getElementById("message-kind").value;
    if (!text) { setMsg(msg, "Write a message first.", "error"); return; }
    const body = { message: text };
    if (deviceId) body.device_id = deviceId;
    else body.kind = kind;
    button.disabled = true;
    try {
      await api("/v1/staff/messages", { method: "POST", body });
      setMsg(msg, "Message queued. It shows on the computer at its next contact.", "ok");
      document.getElementById("message-text").value = "";
    } catch (e) {
      setMsg(msg, e.message, "error");
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById("type-requests-refresh").addEventListener("click", loadTypeRequests);
  document.getElementById("type-requests-status").addEventListener("change", loadTypeRequests);
  document.getElementById("credit-apps-refresh").addEventListener("click", loadCreditApplications);
  document.getElementById("credit-apps-status").addEventListener("change", loadCreditApplications);
  document.getElementById("deposits-refresh").addEventListener("click", loadDeposits);
  document.getElementById("deposits-status").addEventListener("change", loadDeposits);
  document.getElementById("loans-refresh").addEventListener("click", loadLoans);
  document.getElementById("loans-status").addEventListener("change", loadLoans);
  document.getElementById("tickets-refresh").addEventListener("click", loadTickets);
  document.getElementById("tickets-status").addEventListener("change", loadTickets);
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
