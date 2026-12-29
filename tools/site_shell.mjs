const NAV = [
  ["/personal", "Personal", "personal"],
  ["/business-banking", "Business", "business"],
  ["/rates", "Rates & Fees", "rates"],
  ["/membership", "Account types", "membership"],
  ["/emerald-card", "Cards", "card"],
  ["/borrowing", "Borrowing", "borrowing"],
  ["/helpdesk", "HelpDesk", "helpdesk"],
  ["/about", "About", "about"],
];

const QUICK = [
  ["/open", "Open an account"],
  ["/personal", "Personal banking"],
  ["/business-banking", "Business banking"],
  ["/emerald-card", "Cards & Credit"],
  ["/borrowing", "Loans & borrowing"],
  ["/rates", "Rates & Fees"],
  ["/membership", "Account types"],
  ["/helpdesk", "HelpDesk"],
  ["/contact", "Contact"],
];

const VERSION = "12.10.0";

export function mast(active) {
  const links = NAV.map(([href, label, key]) => `<a${key === active ? ' class="active"' : ""} href="${href}">${label}</a>`).join("\n    ");
  return `<div class="utilbar"><div class="wrap">
  <span>Member owned. Open 24 hours. Books kept outside the game.</span>
  <nav><a href="/helpdesk">HelpDesk</a><a href="/contact">Contact</a><a href="/security">Security</a><a href="/legal">Legal</a><a href="/staff">Staff console</a></nav>
</div></div>
<header class="masthead"><div class="wrap">
  <a class="brand" href="/"><span class="brand-name">Emerald Union of Credit</span><span class="brand-tag">Member banking</span></a>
  <div class="mast-actions"><a class="btn small ghost-light" href="/signin">Sign in</a><a class="btn small gold" href="/open">Open an account</a></div>
  <button class="nav-toggle" type="button" data-nav-toggle aria-controls="mainnav" aria-expanded="false">Menu</button>
  <nav class="mainnav" id="mainnav" aria-label="Main">
    ${links}
  </nav>
</div></header>
<nav class="subnav site-quickbar" aria-label="Quick links"><div class="wrap">
  ${QUICK.map(([href, label]) => `<a href="${href}">${label}</a>`).join("\n  ")}
</div></nav>`;
}

export function foot() {
  return `<footer class="footer"><div class="wrap">
  <div class="footcols">
    <div>
      <h4>Emerald Union of Credit</h4>
      <p>A member-owned credit union for the realm. Checking and savings account types, cards on floppy disks, Credit Card Classic, Credit Card Plus, Credit Card Business, Credit Card Business Plus, Debit Business, business analytics, paper cheques, Emerald bills and custom statements, with the books kept outside the game, twenty-four hours a day.</p>
    </div>
    <div>
      <h4>Personal</h4>
      <ul><li><a href="/personal">Personal banking</a></li><li><a href="/emerald-card">Cards</a></li><li><a href="/borrowing">Borrowing and credit</a></li><li><a href="/membership">Account types</a></li><li><a href="/rates">Rates &amp; Fees</a></li></ul>
    </div>
    <div>
      <h4>Business and access</h4>
      <ul><li><a href="/business-banking">Business banking</a></li><li><a href="/open">Open an account</a></li><li><a href="/signin">Sign in</a></li><li><a href="/staff">Staff console</a></li></ul>
    </div>
    <div>
      <h4>About the Union</h4>
      <ul><li><a href="/about">About</a></li><li><a href="/security">Security</a></li><li><a href="/helpdesk">HelpDesk</a></li><li><a href="/contact">Contact</a></li><li><a href="/legal">Legal</a></li></ul>
    </div>
  </div>
  <div class="footbase">
    <span>Emerald Union of Credit. Member accounts are held by the EUC Core.</span>
    <nav><a href="/rates">Rates &amp; Fees</a><a href="/helpdesk">HelpDesk</a><a href="/legal">Legal</a></nav>
  </div>
</div></footer>`;
}

export function page({ title, desc, active = "", body, scripts = ["public.js"] }) {
  const scriptTags = scripts.map((s) => `<script src="/assets/${s}?v=${VERSION}"></script>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${desc}">
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/assets/styles.css?v=${VERSION}">
</head>
<body class="site-body">
<a class="skip-link" href="#main-content">Skip to content</a>
<div class="scroll-progress" id="scroll-progress"></div>
${mast(active)}

<main id="main-content">
${body}
</main>

${foot()}

<a class="back-top" href="#" aria-label="Back to top">Top</a>
<script src="/assets/common.js?v=${VERSION}"></script>
${scriptTags}
</body>
</html>
`;
}

export function head(title, lead, crumb) {
  return `<section class="pagehead"><div class="wrap">
  <p class="crumbs"><a href="/">Home</a> / ${crumb}</p>
  <h1>${title}</h1>
  <p>${lead}</p>
</div></section>`;
}

export function box(title, inner) {
  return `<div class="box"><h2 class="box-head">${title}</h2><div class="box-body">${inner}</div></div>`;
}

export function linkBox(title, links) {
  return box(title, `<ul class="linklist">${links.map(([href, label]) => `<li><a href="${href}">${label}</a></li>`).join("")}</ul>`);
}

export function loginForm() {
  return `<form id="login-form" class="stack" autocomplete="on">
    <div class="field">
      <label for="login-handle">Handle</label>
      <input id="login-handle" name="handle" autocomplete="username" required>
    </div>
    <div class="field">
      <label for="login-password">Password</label>
      <input id="login-password" name="password" type="password" autocomplete="current-password" required>
    </div>
    <div class="field hidden" id="login-totp-field">
      <label for="login-totp">6-digit code</label>
      <input id="login-totp" name="totp" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code">
    </div>
    <button class="btn" type="submit">Sign in</button>
    <p class="msg" id="login-msg" role="status"></p>
  </form>`;
}

export const SIDEBAR_HELP = box("Need a hand?", `<p>Read <a href="/helpdesk">HelpDesk</a> for answers to common questions. Sign in and open HelpDesk to send a ticket to staff.</p>`);
export const SIDEBAR_OPEN = box("Open an account", `<p>A new membership opens with a Freedom Checking account. Add a Freedom Savings account any time. It takes a minute.</p><p><a class="btn small gold" href="/open">Open an account</a></p>`);
export const SIDEBAR_RATES = linkBox("Rates and products", [[ "/rates", "Rates & Fees" ], [ "/membership", "Account types" ], [ "/personal", "Personal banking" ], [ "/emerald-card", "Cards" ], [ "/borrowing", "Borrowing" ]]);
export const SIDEBAR_BUSINESS = linkBox("Business banking", [[ "/business-banking", "Business banking" ], [ "/rates", "Rates & Fees" ], [ "/membership", "Account types" ], [ "/helpdesk", "HelpDesk" ]]);
