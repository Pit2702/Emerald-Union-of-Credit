(function () {
  const { api, el, clear, formatMoney, setMsg } = EUC;

  function percent(bps) {
    return (bps / 100).toFixed(2) + "%";
  }

  async function alreadySignedIn() {
    try {
      await api("/v1/me");
      window.location.href = "/app";
    } catch (e) {
      return;
    }
  }

  async function loadTiers() {
    const tbody = document.querySelector("#tiers-table tbody");
    const note = document.getElementById("rates-note");
    if (!tbody) return;
    try {
      const res = await api("/v1/tiers");
      clear(tbody);
      for (const tier of res.tiers) {
        const row = el("tr", {},
          el("td", { text: tier.name }),
          el("td", { class: "num", text: formatMoney(tier.monthly_fee_cents) }),
          el("td", { class: "num", text: "+" + percent(tier.savings_bonus_bps) }),
          el("td", { class: "num", text: formatMoney(tier.transfer_limit_day_cents) }),
          el("td", { class: "num", text: formatMoney(tier.debit_daily_limit_cents) }),
          el("td", { class: "num", text: formatMoney(tier.credit_limit_cents) }),
          el("td", { class: "num", text: percent(tier.credit_apr_bps) }),
          el("td", { class: "num", text: tier.auto ? formatMoney(tier.min_deposit_cents) : "Staff only" }),
        );
        tbody.append(row);
      }
      note.textContent = "Auto from deposits: the tier starts when total checking and savings reach that amount. Interest and limits are shown in full on the day you become a member.";
    } catch (e) {
      note.textContent = e.message;
    }
  }

  function bindLogin() {
    const form = document.getElementById("login-form");
    const msg = document.getElementById("login-msg");
    const totpField = document.getElementById("login-totp-field");
    const totpInput = document.getElementById("login-totp");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMsg(msg, "");
      const body = {
        handle: document.getElementById("login-handle").value.trim(),
        password: document.getElementById("login-password").value,
      };
      if (!totpField.classList.contains("hidden") && totpInput.value.trim()) body.totp = totpInput.value.trim();
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        await api("/v1/auth/login", { method: "POST", body });
        window.location.href = "/app";
      } catch (e) {
        if (e.code === "totp_required") {
          totpField.classList.remove("hidden");
          totpInput.required = true;
          if (!totpInput.value) totpInput.focus();
          setMsg(msg, e.message, "error");
        } else {
          setMsg(msg, e.message, "error");
        }
      } finally {
        button.disabled = false;
      }
    });
  }

  function bindRegister() {
    const form = document.getElementById("register-form");
    const msg = document.getElementById("register-msg");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMsg(msg, "");
      const body = {
        handle: document.getElementById("reg-handle").value.trim(),
        password: document.getElementById("reg-password").value,
      };
      const email = document.getElementById("reg-email").value.trim();
      if (email) body.email = email;
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        await api("/v1/members/register", { method: "POST", body });
        window.location.href = "/app";
      } catch (e) {
        setMsg(msg, e.message, "error");
      } finally {
        button.disabled = false;
      }
    });
  }

  alreadySignedIn();
  loadTiers();
  bindLogin();
  bindRegister();
})();
