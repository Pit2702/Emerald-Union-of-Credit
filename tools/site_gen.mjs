import fs from "node:fs";
import { page, head, box, linkBox, loginForm, SIDEBAR_HELP, SIDEBAR_OPEN, SIDEBAR_BUSINESS } from "./site_shell.mjs";

const OUT = "core/web";
const files = {};
const TIER_HEAD = '<thead><tr><th>Tier</th><th class="num">Monthly fee</th><th class="num">Savings bonus</th><th class="num">Transfers a day</th><th class="num">Debit card a day</th><th class="num">Credit limit</th><th class="num">Credit APR</th><th class="num">Auto tier at</th></tr></thead>';

files["index.html"] = page({
  title: "Emerald Union of Credit | Member banking, open 24 hours",
  desc: "The Emerald Union of Credit is a member-owned bank for the realm. Savings and checking accounts, debit and credit cards, cheques, Emerald Notes and business banking, open around the clock.",
  active: "home",
  scripts: ["public.js", "index.js"],
  body: `<section class="hero">
  <div class="hero-grid">
    <div>
      <p class="eyebrow">Member owned. Open 24 hours.</p>
      <h1>A member-owned bank<br>for the realm.</h1>
      <p class="lead">Savings and checking accounts, debit and credit cards, cheques, Emerald Notes and business banking. The Union keeps its books outside the game, so your money keeps working while the server is off.</p>
      <div class="hero-actions">
        <a class="btn gold" href="/open">Open an account</a>
        <a class="btn ghost-light" href="/personal">See personal banking</a>
      </div>
    </div>
    <article class="card signin-box">
      <h2 class="card-h">Online banking sign in</h2>
      ${loginForm()}
      <p class="muted small" style="margin-top:10px;">New to the Union? <a href="/open">Open an account</a>. Staff use the <a href="/staff">staff console</a>.</p>
    </article>
  </div>
</section>

<section class="wrap" style="padding-top:18px;">
  <div class="quickfacts">
    <div><strong data-stat="members">...</strong>active members</div>
    <div><strong data-stat="accounts">...</strong>open accounts</div>
    <div><strong data-stat="deposits">...</strong>held in member accounts</div>
    <div><strong>24 hours</strong>online, every day</div>
    <div><strong data-stat="updated">...</strong>schedule read at</div>
  </div>

  <div class="tilegrid">
    <article class="tile">
      <h3>Personal banking</h3>
      <p>An Everyday Checking account and an Emerald Savings account from day one. Interest posts every day, and your tier grows as your balance does.</p>
      <a class="more" href="/personal">Personal banking</a>
    </article>
    <article class="tile">
      <h3>Cards and credit</h3>
      <p>The Emerald Card spends from your account, online or at a Pocket POS. A Credit Line gives you a limit set by your tier, with monthly statements.</p>
      <a class="more" href="/emerald-card">Emerald Card</a>
    </article>
    <article class="tile">
      <h3>Business banking</h3>
      <p>Register a corporation for a Treasury Account, add officers, company cards, invoices and a payroll run that pays your whole staff at once.</p>
      <a class="more" href="/business-banking">Business banking</a>
    </article>
  </div>
</section>

<section class="wrap layout">
  <div class="prose">
    <h2>What the Union does</h2>
    <div class="service-grid">
      <div class="service"><h3>Everyday accounts</h3><p>Checking and savings with daily interest, a monthly statement and a CSV download for your records.</p></div>
      <div class="service"><h3>Emerald Card</h3><p>A debit card linked to your account. Set a PIN, pay in shops, freeze or cancel it at any time.</p></div>
      <div class="service"><h3>Credit Line</h3><p>A credit account with a limit and an interest rate set by your tier. Statements each month, and a credit score from 300 to 850.</p></div>
      <div class="service"><h3>Cheques and Emerald Notes</h3><p>Write a cheque to another member, or hold printed Emerald Notes and redeem them at the web page, an ATM or a Mint desk.</p></div>
      <div class="service"><h3>Standing payments</h3><p>Send a fixed amount on a timer. Each payment is a normal transfer, and you can cancel it whenever you like.</p></div>
      <div class="service"><h3>Business banking</h3><p>A Treasury Account, officers, company cards, invoices and payroll for registered corporations.</p></div>
    </div>

    <h2>Rates at a glance</h2>
    <div class="rateboard">
      <div class="rb"><p class="k">Savings, base rate</p><p class="v" data-rate="savings">...</p><p class="s">a year, plus your tier bonus</p></div>
      <div class="rb"><p class="k">Checking, base rate</p><p class="v" data-rate="checking">...</p><p class="s">a year</p></div>
      <div class="rb"><p class="k">Transfer fee</p><p class="v" data-rate="transfer-fee">...</p><p class="s">of each transfer</p></div>
    </div>
    <p style="margin-top:12px;">Interest posts once a day. Every tier adds its own bonus to the savings rate and brings higher limits on cards, transfers and credit.</p>
    <div class="table-wrap">
      <table data-tier-table="full">
        ${TIER_HEAD}
        <tbody></tbody>
      </table>
    </div>
    <p class="fineprint" data-rates-note>Figures come from the live schedule in the Core.</p>
    <p><a href="/rates">Full rates and fees</a> &middot; <a href="/membership">How tiers work</a></p>

    <h2>How the Union works</h2>
    <h3>Books outside the game</h3>
    <p>The EUC Core runs on its own server. Accounts, interest, statements and cards keep working when the Minecraft server is off, and members can sign in from any browser.</p>
    <h3>One record, many screens</h3>
    <p>The web pages and the in-game Branch computers read and write the same database. A deposit at a branch shows up on your page at once, and a transfer from your page is seen by the ATM.</p>
    <h3>Every posting is chained</h3>
    <p>Money only moves by balanced postings that add up to zero. Each posting is linked by a hash to the one before it, and staff can check the whole chain at any time.</p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_OPEN}
    ${linkBox("Products", [["/personal", "Personal banking"], ["/business-banking", "Business banking"], ["/emerald-card", "Emerald Card"], ["/borrowing", "Borrowing"], ["/rates", "Rates & Fees"]])}
    ${box("The Union by the numbers", `<p><strong data-stat="notes">...</strong> in Emerald Notes outstanding.</p><p><strong data-stat="credit">...</strong> in credit balances outstanding.</p><p class="fineprint">Updated from the Core on each visit.</p>`)}
    ${SIDEBAR_HELP}
  </aside>
</section>`,
});

files["personal.html"] = page({
  title: "Personal banking | Emerald Union of Credit",
  desc: "Everyday Checking, Emerald Savings, the Emerald Card, the Credit Line, cheques and Emerald Notes for members of the Emerald Union of Credit.",
  active: "personal",
  body: `${head("Personal banking", "One membership gives you checking and savings, a debit card and access to credit. Everything works from a browser or from a Branch computer in the game.", "Personal")}
<section class="wrap layout">
  <div class="prose">
    <h2>Everyday Checking</h2>
    <p>Every membership opens with an Everyday Checking account. It is the account you spend from day to day.</p>
    <ul>
      <li>No minimum balance. Interest posts once a day at the checking base rate.</li>
      <li>Send money to any account or to another member by handle, up to your tier's daily transfer limit.</li>
      <li>Pay with the Emerald Card, by standing payments, or by cheque.</li>
      <li>Frozen accounts can still receive money, but cannot send it.</li>
    </ul>

    <h2>Emerald Savings</h2>
    <p>Emerald Savings is the account that pays you more the higher your tier.</p>
    <ul>
      <li>Interest is the savings base rate plus your tier's savings bonus, posted once a day on any open savings balance.</li>
      <li>Higher tiers open automatically as your total checking and savings grow, or staff can set a tier for you.</li>
      <li>Move money between your two accounts at any time, with no fee.</li>
    </ul>
    <p>See the current rates on the <a href="/rates">Rates &amp; Fees</a> page, and how each tier is set on the <a href="/membership">Membership</a> page.</p>

    <h2>Emerald Card</h2>
    <p>A debit card that spends from your account. Open it from the cards page, set a PIN, and use it in shops at a Pocket POS or to sign in quickly. Each tier sets a daily card limit. See <a href="/emerald-card">Emerald Card</a>.</p>

    <h2>Credit Line</h2>
    <p>A credit account with a limit and an interest rate set by your tier. You get a monthly statement with a minimum payment and a due date, you can pay from your accounts at any time, and your credit score moves with the results. See <a href="/borrowing">Borrowing</a>.</p>

    <h2>Cheques and Emerald Notes</h2>
    <ul>
      <li><strong>Cheques.</strong> Write a cheque to another member by handle. The money stays in your account until the payee deposits it. A cheque expires 180 days after it is written.</li>
      <li><strong>Emerald Notes.</strong> Printed notes issued in fixed values, from the Mint desk or the web pages. Redeem them at the web page, an ATM or a Mint desk.</li>
    </ul>

    <h2>Standing payments, statements and alerts</h2>
    <ul>
      <li>Standing payments send a fixed amount on a schedule. Cancel one at any time.</li>
      <li>A statement is made each month for every account. Read it on the payments page and download it as a CSV file.</li>
      <li>Alerts tell you when statements are ready and when payments go through. You can also get copies by email if you add an email address and the Union has mail set up.</li>
    </ul>

    <h2>What you need to join</h2>
    <ul>
      <li>A handle, 3 to 24 letters, numbers or underscore.</li>
      <li>A password of at least 10 characters. Two-step codes can be added after you join.</li>
      <li>An email address is optional.</li>
    </ul>
    <p><a class="btn gold" href="/open">Open an account</a></p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_OPEN}
    <div class="box"><h2 class="box-head">Today's base rates</h2><div class="box-body">
      <p>Savings <strong data-rate="savings">...</strong> a year<br>Checking <strong data-rate="checking">...</strong> a year</p>
      <p class="fineprint">Your tier bonus is added to the savings rate. <a href="/rates">All rates and fees</a></p>
    </div></div>
    ${linkBox("More for members", [["/emerald-card", "Emerald Card"], ["/borrowing", "Borrowing"], ["/membership", "Membership tiers"], ["/business-banking", "Business banking"]])}
    ${SIDEBAR_HELP}
  </aside>
</section>`,
});

files["business-banking.html"] = page({
  title: "Business banking | Emerald Union of Credit",
  desc: "Register a corporation with the Emerald Union of Credit for a Treasury Account, officers, company cards, invoices and payroll.",
  active: "business",
  body: `${head("Business banking", "Register a corporation and run its money from one Treasury Account, with officers, company cards, invoices and payroll under it.", "Business")}
<section class="wrap layout">
  <div class="prose">
    <h2>Treasury Account</h2>
    <p>Every registered corporation gets a Treasury Account on the Business tier. It holds the corporation's money, separate from any member's own accounts.</p>
    <ul>
      <li>Transfers from the Treasury pay officers, companies or members. They do not count toward any member's personal daily limit.</li>
      <li>The Business tier sets the treasury's daily card limit, transfer limit, credit limit and credit rate. See the <a href="/rates">Rates &amp; Fees</a> page.</li>
      <li>Business is a staff-set tier. A corporation needs to be registered before it is applied.</li>
    </ul>

    <h2>Officers</h2>
    <p>Name the members who may act for the corporation. Officers can move treasury money, open company cards, create invoices and run payroll. Remove an officer when they step down.</p>

    <h2>Company cards</h2>
    <p>Issue an Emerald Card against the Treasury Account for a member of staff. Each card has its own PIN and spends from the treasury up to the Business daily card limit. Freeze or cancel a card at any time.</p>

    <h2>Invoices</h2>
    <p>Create an invoice to another member, with the amount and what it is for. The member pays it from their account on their payments page. Void an invoice if it was sent in error.</p>

    <h2>Payroll</h2>
    <p>One payroll run pays a list of members from the Treasury in a single step. Enter one line for each payment, check the total, and run it. Each payment is a normal transfer and appears on the member's history.</p>

    <h2>Who can use it</h2>
    <ul>
      <li>Any signed-in member can register a corporation from the business page.</li>
      <li>The Treasury Account uses the Business tier.</li>
      <li>Invoices, payroll, officers and company cards are on the same page.</li>
    </ul>
    <p><a class="btn" href="/app">Sign in to business banking</a></p>
    <p class="fineprint">The business page is inside online banking. Sign in first, then open Business from the menu.</p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_BUSINESS}
    <div class="box"><h2 class="box-head">Business tier at a glance</h2><div class="box-body">
      <p>Monthly fee, card limit, transfer limit and credit terms for the Business tier come from the live schedule.</p>
      <p><a href="/rates">Rates &amp; Fees</a></p>
    </div></div>
    ${SIDEBAR_HELP}
  </aside>
</section>`,
});

files["rates.html"] = page({
  title: "Rates & Fees | Emerald Union of Credit",
  desc: "Live savings and checking rates, tier limits, credit rates, card limits and the fees charged by the Emerald Union of Credit.",
  active: "rates",
  body: `${head("Rates &amp; Fees", "The schedule the Core uses today. Rates and limits are set by the Union and can change. This page reads them live from the bank's records.", "Rates &amp; Fees")}
<section class="wrap layout">
  <div class="prose">
    <div class="noticebar">Every figure on this page comes from the live schedule in the Core. If the Union changes a rate, the new figure shows here at once.</div>

    <h2>Interest rates</h2>
    <div class="rateboard">
      <div class="rb"><p class="k">Savings, base rate</p><p class="v" data-rate="savings">...</p><p class="s">a year, before your tier bonus</p></div>
      <div class="rb"><p class="k">Checking, base rate</p><p class="v" data-rate="checking">...</p><p class="s">a year</p></div>
      <div class="rb"><p class="k">Transfer fee</p><p class="v" data-rate="transfer-fee">...</p><p class="s">of each transfer</p></div>
    </div>
    <p style="margin-top:12px;">Interest is worked out daily on the balance and posted once a day. Emerald Savings pays the savings base rate plus your tier's bonus. Everyday Checking pays the checking base rate with no bonus. Credit is charged differently, as described below.</p>

    <h2>Tier schedule</h2>
    <div class="table-wrap">
      <table data-tier-table="full">
        ${TIER_HEAD}
        <tbody></tbody>
      </table>
    </div>
    <p class="fineprint" data-rates-note>Figures come from the live schedule in the Core.</p>
    <p><strong>Auto tier at</strong> is the total of your checking and savings balances at which the tier starts by itself. "Staff only" means a member of staff sets that tier. Business is set for registered corporations.</p>

    <h2>Fees</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Service</th><th>Fee today</th></tr></thead>
        <tbody>
          <tr><td>Transfer to another account or member</td><td data-rate="transfer-fee">...</td></tr>
          <tr><td>Monthly tier fee</td><td>Shown for each tier in the schedule above</td></tr>
        </tbody>
      </table>
    </div>
    <p>No other fee is set in the system today. Writing and depositing cheques, redeeming Emerald Notes, standing payments, statements, freezing or cancelling a card, opening a Credit Line, registering a corporation, invoices and payroll carry no charge. If the Union adds a fee, it is listed on this page.</p>

    <h2>Notes in circulation</h2>
    <p>Emerald Notes are printed in these values: <strong data-rate="note-denominations">...</strong>. Notes are issued by the Mint desk and redeemed for their full value.</p>

    <h2>Credit interest and payments</h2>
    <ul>
      <li>Each tier sets a credit limit and a credit APR. The APR is the yearly rate.</li>
      <li>Once a month, on your statement day, the Union makes a statement with the balance, a minimum payment and a due date 21 days later.</li>
      <li>The minimum payment is the larger of $10.00 or 5% of the statement balance.</li>
      <li>If the balance is not paid in full by the due date, interest is charged on the unpaid part at one twelfth of the APR.</li>
      <li>You can pay the Credit Line from your accounts at any time, before or after the statement.</li>
    </ul>
    <p>Questions about a figure? See <a href="/help">Help</a> or <a href="/contact">Contact</a>.</p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_OPEN}
    ${linkBox("More on rates", [["/membership", "How tiers work"], ["/borrowing", "Credit Line"], ["/emerald-card", "Card limits"], ["/help", "Help"]])}
    <div class="box"><h2 class="box-head">Rates can change</h2><div class="box-body"><p>The Union sets rates and fees and may change them. The schedule on this page is the one in force now.</p></div></div>
    ${SIDEBAR_HELP}
  </aside>
</section>`,
});

files["membership.html"] = page({
  title: "Membership and tiers | Emerald Union of Credit",
  desc: "How membership works at the Emerald Union of Credit, and how the Member, Preferred, Private and Business tiers change your rates, limits and credit line.",
  active: "membership",
  body: `${head("Membership and tiers", "Every member belongs to the Union. Your tier is decided by how much you keep with the Union, or by a member of staff.", "Membership")}
<section class="wrap layout">
  <div class="prose">
    <h2>Joining</h2>
    <ol class="steps">
      <li>Open an account with a handle and a password of at least 10 characters. An email address is optional.</li>
      <li>Your membership starts at once with an Everyday Checking account, an Emerald Savings account and the Member tier.</li>
      <li>Sign in to see your accounts, move money and download statements.</li>
      <li>Add an Emerald Card or a Credit Line from the cards page when you need them.</li>
    </ol>
    <p><a class="btn gold" href="/open">Open an account</a></p>

    <h2>The four tiers</h2>
    <p>Tiers reward members who keep more with the Union. A higher tier pays more on savings and brings higher limits on transfers, cards and credit, at a different credit rate.</p>
    <div class="table-wrap">
      <table data-tier-table="full">
        ${TIER_HEAD}
        <tbody></tbody>
      </table>
    </div>
    <p class="fineprint" data-rates-note>Figures come from the live schedule in the Core.</p>

    <h2>How your tier is set</h2>
    <ul>
      <li><strong>Automatic.</strong> After each day's interest, the Union totals your checking and savings. If the total reaches the "Auto tier at" amount for a higher tier, that tier starts by itself.</li>
      <li><strong>By staff.</strong> A member of staff can set a tier or fix it in place for a member, for example while a large payment is on its way.</li>
      <li><strong>Business.</strong> The Business tier belongs to registered corporations and is set by staff only.</li>
    </ul>

    <h2>What a tier changes</h2>
    <ul>
      <li><strong>Savings bonus.</strong> Added to the savings base rate on your Emerald Savings account.</li>
      <li><strong>Transfers a day.</strong> The most you can send from your own accounts in one UTC day.</li>
      <li><strong>Debit card a day.</strong> The most the Emerald Card can spend in one day.</li>
      <li><strong>Credit limit and APR.</strong> The starting limit and yearly rate on a Credit Line opened on that tier.</li>
      <li><strong>Monthly fee.</strong> The tier's monthly fee as shown in the schedule.</li>
    </ul>
    <p>Transfers from a corporation's Treasury Account do not count toward a member's daily limit.</p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_OPEN}
    ${linkBox("Members", [["/personal", "Personal banking"], ["/emerald-card", "Emerald Card"], ["/borrowing", "Borrowing"], ["/rates", "Rates & Fees"]])}
    <div class="box"><h2 class="box-head">Start at Member</h2><div class="box-body"><p>New members start on the Member tier, which has no monthly fee. Move up as your savings grow.</p></div></div>
    ${SIDEBAR_HELP}
  </aside>
</section>`,
});

files["emerald-card.html"] = page({
  title: "Emerald Card, debit and credit cards | Emerald Union of Credit",
  desc: "The Emerald Card debit card and the credit card from the Emerald Union of Credit: daily limits, credit limits, freezing, PIN changes and Pocket POS payments.",
  active: "card",
  body: `${head("The Emerald Card", "A debit card that spends from your account, and a credit card that spends on your Credit Line. Both live on the cards page, behind your sign-in.", "Emerald Card")}
<section class="wrap layout">
  <div class="prose">
    <h2>The Emerald Card (debit)</h2>
    <p>The Emerald Card is a debit card. It spends money you already hold, straight from one of your accounts.</p>
    <ul>
      <li><strong>Issue a card.</strong> Open the cards page, pick the account it should spend from, and choose a PIN.</li>
      <li><strong>Pay in shops.</strong> Give the card number and PIN at a Pocket POS, or sign in with the card number and PIN to use the cards page quickly.</li>
      <li><strong>Daily limit.</strong> Each tier sets the most the card can spend in one day.</li>
      <li><strong>Control.</strong> Freeze a card to stop spending, cancel it for good, or change the PIN at any time.</li>
    </ul>

    <h2>The credit card</h2>
    <p>A credit card is issued on a Credit Line. It spends up to your credit limit instead of from your account balance.</p>
    <ul>
      <li><strong>Open a Credit Line</strong> from the cards page. Your limit and APR start from your tier.</li>
      <li><strong>Statements.</strong> Once a month you get a statement with the balance, the minimum payment and the due date. Pay from your checking or savings account.</li>
      <li><strong>Interest.</strong> If the balance is not paid in full by the due date, interest is charged on the unpaid part at one twelfth of the APR.</li>
      <li><strong>Control.</strong> Freeze a card if it goes missing, or cancel it. Payments on the Credit Line still go through.</li>
    </ul>
    <p><a href="/borrowing">More about the Credit Line and your credit score</a></p>

    <h2>Card limits by tier</h2>
    <div class="table-wrap">
      <table data-tier-table="limits">
        <thead><tr><th>Tier</th><th class="num">Debit card a day</th><th class="num">Transfers a day</th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
    <h2>Credit by tier</h2>
    <div class="table-wrap">
      <table data-tier-table="credit">
        <thead><tr><th>Tier</th><th class="num">Credit limit</th><th class="num">Credit APR</th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
    <p class="fineprint" data-rates-note>Figures come from the live schedule in the Core.</p>

    <h2>Safety</h2>
    <ul>
      <li>Never share your PIN or card number. The Union never asks for them.</li>
      <li>When you sign in with a card, only sign in at the Union's own address.</li>
      <li>Freeze a card as soon as you think someone else has it.</li>
    </ul>
    <p><a class="btn" href="/cards">Go to cards</a> <a class="btn ghost" href="/signin">Sign in first</a></p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_OPEN}
    ${linkBox("Cards and credit", [["/cards", "Cards page"], ["/borrowing", "Borrowing"], ["/rates", "Rates & Fees"], ["/security", "Security"]])}
    ${SIDEBAR_HELP}
  </aside>
</section>`,
});

import { morePages } from "./site_pages2.mjs";
Object.assign(files, morePages({ page, head, box, linkBox, loginForm, SIDEBAR_HELP, SIDEBAR_OPEN }));

for (const [name, html] of Object.entries(files)) fs.writeFileSync(`${OUT}/${name}`, html);
console.log("wrote", Object.keys(files).length, "pages");
