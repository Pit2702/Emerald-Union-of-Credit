(function () {
  const { api, el, clear, formatDate, parseDollars, setMsg } = EUC;
  const WRITE_ROLES = ["teller", "manager", "admin"];
  let staff = null;
  let writing = false;

  function printBox(id, title, lines) {
    const box = document.getElementById(id);
    clear(box);
    box.append(el("div", { class: "print-box", text: [title].concat(lines).join("\n") }));
  }

  function notePrint(note, holder) {
    printBox("note-print", "EMERALD UNION OF CREDIT / EMERALD NOTE", [
      "Value: " + note.denomination,
      "Serial: " + note.serial,
      "Series: " + note.series,
      "Redeem code: " + note.code,
      "Holder: @" + holder,
      "",
      "Redeem with the serial and code in a member account or at an ATM.",
    ]);
  }

  function chequePrint(cheque) {
    printBox("cheque-print", "EMERALD UNION OF CREDIT / CHEQUE", [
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
    ].filter(Boolean));
  }

  async function loadNotes() {
    const body = document.querySelector("#notes-table tbody");
    clear(body);
    try {
      const status = document.getElementById("notes-status").value;
      const res = await api("/v1/staff/notes?limit=100" + (status ? "&status=" + encodeURIComponent(status) : ""));
      const select = document.getElementById("ni-denom");
      if (writing && select.dataset.filled !== "1") {
        clear(select);
        for (const cents of res.denominations || []) {
          select.append(el("option", { value: String(cents), text: EUC.formatMoney(cents) }));
        }
        select.dataset.filled = "1";
      }
      if (!res.notes.length) {
        body.append(el("tr", null, el("td", { colspan: "6", class: "muted small", text: "No notes yet." })));
        return;
      }
      for (const note of res.notes) {
        body.append(el("tr", null,
          el("td", { text: note.serial }),
          el("td", { class: "num", text: note.denomination }),
          el("td", { text: note.series }),
          el("td", { text: note.holder ? "@" + note.holder : "" }),
          el("td", { text: note.status }),
          el("td", { text: formatDate(note.issued_at) })));
      }
    } catch (e) {
      body.append(el("tr", null, el("td", { colspan: "6", class: "msg error", text: e.message })));
    }
  }

  async function loadCheques() {
    const body = document.querySelector("#cheques-table tbody");
    clear(body);
    try {
      const status = document.getElementById("cheques-status").value;
      const res = await api("/v1/staff/cheques?limit=100" + (status ? "&status=" + encodeURIComponent(status) : ""));
      if (!res.cheques.length) {
        body.append(el("tr", null, el("td", { colspan: "7", class: "muted small", text: "No cheques yet." })));
        return;
      }
      for (const cheque of res.cheques) {
        body.append(el("tr", null,
          el("td", { text: cheque.id }),
          el("td", { text: cheque.issuer_handle ? "@" + cheque.issuer_handle : "" }),
          el("td", { text: "@" + cheque.payee_handle }),
          el("td", { class: "num", text: cheque.amount }),
          el("td", { text: cheque.memo || "" }),
          el("td", { text: cheque.status }),
          el("td", { text: formatDate(cheque.issued_at) })));
      }
    } catch (e) {
      body.append(el("tr", null, el("td", { colspan: "7", class: "msg error", text: e.message })));
    }
  }

  function applyRole() {
    writing = WRITE_ROLES.includes(staff.role);
    document.getElementById("note-desk").classList.toggle("hidden", !writing);
    document.getElementById("cheque-desk").classList.toggle("hidden", !writing);
    let note = "";
    if (staff.role === "auditor") note = "Auditor view: lists only. Ask a teller, manager or admin to print notes and cheques.";
    else if (!writing) note = "Your role can view the registry but cannot print notes or cheques.";
    document.getElementById("mint-role").textContent = "Signed in as " + staff.role + ". " + note;
  }

  async function enter() {
    staff = await EUC.staffRole();
    if (!staff) return;
    document.getElementById("mint-login").classList.add("hidden");
    document.getElementById("mint-console").classList.remove("hidden");
    document.getElementById("mint-who").textContent = "@" + staff.handle;
    applyRole();
    await Promise.all([loadNotes(), loadCheques()]);
  }

  document.getElementById("mint-login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const msg = document.getElementById("mint-login-msg");
    setMsg(msg, "");
    const button = event.currentTarget.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await api("/v1/staff/login", { method: "POST", body: { handle: document.getElementById("mint-handle").value.trim(), password: document.getElementById("mint-password").value, totp: document.getElementById("mint-totp").value.trim() } });
      await enter();
    } catch (e) {
      setMsg(msg, e.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("note-issue-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const msg = document.getElementById("note-issue-msg");
    setMsg(msg, "");
    const body = { handle: document.getElementById("ni-handle").value.trim(), denomination_cents: Number(document.getElementById("ni-denom").value) };
    const account = document.getElementById("ni-account").value.trim();
    if (account) body.account_id = account;
    const button = event.currentTarget.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const res = await api("/v1/staff/notes", { method: "POST", body });
      notePrint(res.note, res.holder);
      setMsg(msg, "Note " + res.note.serial + " printed for @" + res.holder + ". New account balance: " + res.account.balance + ".", "ok");
      document.getElementById("ni-handle").value = "";
      document.getElementById("ni-account").value = "";
      await loadNotes();
    } catch (e) {
      setMsg(msg, e.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("cheque-issue-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const msg = document.getElementById("cheque-issue-msg");
    setMsg(msg, "");
    const amountCents = parseDollars(document.getElementById("ci-amount").value);
    if (amountCents === null || amountCents <= 0) { setMsg(msg, "Enter an amount like 40.00.", "error"); return; }
    const body = { handle: document.getElementById("ci-handle").value.trim(), payee_handle: document.getElementById("ci-payee").value.trim(), amount_cents: amountCents, memo: document.getElementById("ci-memo").value.trim() };
    const account = document.getElementById("ci-account").value.trim();
    if (account) body.account_id = account;
    const button = event.currentTarget.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const res = await api("/v1/staff/cheques", { method: "POST", body });
      chequePrint(res.cheque);
      setMsg(msg, "Cheque " + res.cheque.id + " written for @" + res.cheque.issuer_handle + " to @" + res.cheque.payee_handle + ".", "ok");
      document.getElementById("ci-amount").value = "";
      document.getElementById("ci-memo").value = "";
      document.getElementById("ci-account").value = "";
      await loadCheques();
    } catch (e) {
      setMsg(msg, e.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("notes-status").addEventListener("change", loadNotes);
  document.getElementById("cheques-status").addEventListener("change", loadCheques);
  document.getElementById("notes-refresh").addEventListener("click", loadNotes);
  document.getElementById("cheques-refresh").addEventListener("click", loadCheques);
  document.getElementById("mint-signout").addEventListener("click", async () => {
    try { await api("/v1/auth/logout", { method: "POST", body: {} }); } catch (e) { /* ignore */ }
    window.location.href = "/staff";
  });
  enter();
})();
