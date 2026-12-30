(function () {
  const { api, setMsg } = EUC;

  async function alreadySignedIn() {
    try {
      await api("/v1/me");
      window.location.href = "/app";
    } catch (e) {
      return;
    }
  }

  function bindLogin() {
    const form = document.getElementById("login-form");
    if (!form) return;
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
      if (totpField && !totpField.classList.contains("hidden") && totpInput.value.trim()) body.totp = totpInput.value.trim();
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        await api("/v1/auth/login", { method: "POST", body });
        window.location.href = "/app";
      } catch (e) {
        if (e.code === "totp_required" && totpField && totpInput) {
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
    if (!form) return;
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
      const name = document.getElementById("reg-name").value.trim();
      if (name) body.name = name;
      const discord = document.getElementById("reg-discord").value.trim();
      if (discord) body.discord = discord;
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
  bindLogin();
  bindRegister();
})();
