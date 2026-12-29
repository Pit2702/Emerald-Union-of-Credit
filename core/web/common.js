const EUC = (() => {
  async function api(path, options = {}) {
    const opts = { method: options.method || "GET", headers: {}, credentials: "same-origin" };
    if (options.body !== undefined) {
      opts.headers["content-type"] = "application/json";
      opts.body = JSON.stringify(options.body);
    }
    if (options.idempotencyKey) opts.headers["idempotency-key"] = options.idempotencyKey;
    let res;
    try {
      res = await fetch(path, opts);
    } catch (e) {
      const err = new Error("The bank service is not reachable. Check your connection and try again.");
      err.code = "network";
      err.status = 0;
      throw err;
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok || !data || data.ok === false) {
      const err = new Error((data && data.error) || "The request failed.");
      err.code = (data && data.code) || "error";
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
      else node.setAttribute(key, value === true ? "" : String(value));
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function formatMoney(cents) {
    const negative = cents < 0;
    const abs = Math.abs(cents);
    const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const frac = String(abs % 100).padStart(2, "0");
    return `${negative ? "-$" : "$"}${whole}.${frac}`;
  }

  function parseDollars(text) {
    const clean = String(text || "").trim().replace(/[$,\s]/g, "");
    if (!/^-?\d+(\.\d{1,2})?$/.test(clean)) return null;
    const negative = clean.startsWith("-");
    const body = negative ? clean.slice(1) : clean;
    const parts = body.split(".");
    const whole = Number(parts[0]);
    const frac = Number(((parts[1] || "") + "00").slice(0, 2));
    const cents = whole * 100 + frac;
    if (!Number.isSafeInteger(cents)) return null;
    return negative ? -cents : cents;
  }

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function setMsg(node, text, kind) {
    if (!node) return;
    node.textContent = text || "";
    node.className = "msg" + (kind ? " " + kind : "");
  }

  function newKey() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return "web-" + window.crypto.randomUUID();
    return "web-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
  }

  const KIND_LABELS = {
    transfer: "Transfer",
    interest: "Interest",
    issue: "Deposit",
    recall: "Withdrawal",
    deposit: "Deposit",
    withdraw: "Withdrawal",
    fee: "Fee",
    card: "Card payment",
    card_payment: "Card payment",
    card_purchase: "Card purchase",
    card_fee: "Card fee",
    cash_advance: "Cash advance",
    credit_payment: "Credit payment",
    credit_interest: "Credit interest",
    credit_late_fee: "Credit late fee",
    credit_plus_fee: "Credit Card Plus fee",
    monthly_fee: "Monthly fee",
    cheque: "Cheque",
    cheque_clear: "Cheque cleared",
    cheque_deposit: "Cheque deposit",
    cheque_certify: "Certified cheque funded",
    cheque_refund: "Cheque refund",
    credit: "Credit purchase",
    note: "Emerald bill",
    note_issue: "Emerald bill issued",
    note_redeem: "Emerald bill redeemed",
    invoice: "Invoice",
    invoice_payment: "Invoice payment",
    payroll: "Payroll",
    corp_transfer: "Business transfer",
    atm_withdraw: "ATM withdrawal",
    pin_change_fee: "PIN change fee",
    card_payment: "Card payment",
    term_deposit_open: "Term deposit opened",
    term_deposit_maturity: "Term deposit maturity",
    term_deposit_withdraw: "Term deposit early withdrawal",
    certificate_fee: "Certificate fee",
    loan_disbursement: "Loan payout",
    loan_payment: "Loan payment",
    loan_payoff: "Loan payoff",
    loan_interest: "Loan interest",
    loan_late_fee: "Loan late fee",
    loan_pause: "Loan payment pause",
  };

  function formatPercent(bps) {
    return (Number(bps || 0) / 100).toFixed(2) + "%";
  }

  function statusPill(status) {
    const text = String(status || "").replace(/_/g, " ");
    const warn = ["frozen", "cancelled", "locked", "revoked", "overdue", "declined", "pending", "pending_review", "offered", "closed", "carried", "defaulted", "cheque_pending", "withdrawn_early", "missed", "flagged"].includes(status);
    return el("span", { class: "pill" + (warn ? " warn" : ""), text });
  }

  function kindLabel(kind) {
    return KIND_LABELS[kind] || (kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : "Entry");
  }

  async function staffRole() {
    try {
      const res = await api("/v1/staff/me");
      return res.staff;
    } catch (e) {
      return null;
    }
  }

  function initReveal() {
    if (!("IntersectionObserver" in window)) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (document.querySelector(".shell")) return;
    const nodes = document.querySelectorAll(".card, .tile, .box, .quickfacts, .rateboard, .sidebar, .hero-grid > div").length
      ? document.querySelectorAll(".card, .tile, .box, .quickfacts, .rateboard, .sidebar, .hero-grid > div")
      : [];
    if (!nodes.length) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("in");
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.06, rootMargin: "0px 0px -24px 0px" });
    nodes.forEach((node, index) => {
      if (node.closest(".features")) node.style.transitionDelay = Math.min(index % 4, 3) * 60 + "ms";
      node.classList.add("reveal");
      observer.observe(node);
    });
  }

  function initNavToggle() {
    const button = document.querySelector("[data-nav-toggle]");
    const nav = document.getElementById("mainnav");
    if (!button || !nav) return;
    const setOpen = (open) => {
      nav.classList.toggle("open", open);
      button.setAttribute("aria-expanded", open ? "true" : "false");
    };
    button.addEventListener("click", () => setOpen(!nav.classList.contains("open")));
    for (const link of nav.querySelectorAll("a")) link.addEventListener("click", () => setOpen(false));
  }

  function initPage() {
    initReveal();
    initNavToggle();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initPage);
  else initPage();

  return { api, el, clear, formatMoney, parseDollars, formatDate, setMsg, newKey, kindLabel, staffRole, formatPercent, statusPill };
})();
