import fs from "node:fs";
import { page, head, box, linkBox, loginForm, SIDEBAR_HELP, SIDEBAR_OPEN, SIDEBAR_BUSINESS } from "./site_shell.mjs";

const OUT = "core/web";
const files = {};
const TYPE_HEAD = '<thead><tr><th>Account type</th><th class="num">Monthly checking fee</th><th class="num">Savings monthly fee</th><th class="num">Checking APR</th><th class="num">Savings APR</th></tr></thead>';
const LIMIT_HEAD = '<thead><tr><th>Account type</th><th class="num">Debit card a day</th><th class="num">Transfers a day</th></tr></thead>';

files["index.html"] = page({
  title: "Emerald Union of Credit | Member banking, open 24 hours",
  desc: "The Emerald Union of Credit is a member-owned bank for the realm. Checking and savings account types, cards on floppy disks, credit cards, paper cheques, Emerald bills and business banking, open around the clock.",
  active: "home",
  scripts: ["public.js", "index.js"],
  body: `<section class="hero">
  <div class="hero-grid">
    <div>
      <p class="eyebrow">Member owned. Open 24 hours.</p>
      <h1>A member-owned bank<br>for the realm.</h1>
      <p class="lead">Checking and savings account types, cards on floppy disks, credit cards, paper cheques, Emerald bills and business banking. The Union keeps its books outside the game, so your money keeps working while the server is off.</p>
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
      <p>Choose Freedom Checking, Freedom Plus or Century Checking, and add a savings account of the same family. Each account type sets its own rates, fees and limits. Statements can be made for any date range, and a calculator shows investment earnings before you open a term deposit.</p>
      <a class="more" href="/personal">Personal banking</a>
    </article>
    <article class="tile">
      <h3>Cards on disks</h3>
      <p>Green floppy disks are Emerald Cards (debit), blue disks are Credit Card Classic and Credit Card Business, and gold disks are Credit Card Plus and Credit Card Business Plus. Write a disk at the Card Desk and use it at the ATM or a Pocket POS.</p>
      <a class="more" href="/emerald-card">Cards</a>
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
      <div class="service"><h3>Account types</h3><p>Freedom Checking, Freedom Plus and Century Checking, each with an optional savings account. Daily interest, monthly fees and a PDF statement for every month.</p></div>
      <div class="service"><h3>Cards and disks</h3><p>Emerald Card, Credit Card Classic, Credit Card Plus, Credit Card Business, Credit Card Business Plus and Debit Business live on floppy disks. Use the card PIN at an ATM or a Pocket POS.</p></div>
      <div class="service"><h3>Credit cards</h3><p>Open a credit card from online banking and get your credit at once. Credit Card Classic is the standard card. Credit Card Plus is a gold-disk card for Freedom Plus and Century Checking members.</p></div>
      <div class="service"><h3>Cheques and Emerald bills</h3><p>Cheques are paper items: members write personal or certified cheques at an ATM, and staff write them at the cheque desk. Emerald bills are printed cash, paid out by ATMs only and redeemed on the web for their full value.</p></div>
      <div class="service"><h3>Transfers and PDFs</h3><p>Move money with a step-by-step wizard: your own accounts, a member handle or an account number. Download statements and single receipts as PDF files.</p></div>
      <div class="service"><h3>Term deposits</h3><p>Fix $50 or more for 30 days to 3 years at a set rate up to 14.00%. Interest is paid at maturity with the principal. Early closure takes a penalty from the interest. Printed certificates cost $5.</p></div>
      <div class="service"><h3>Personal loans</h3><p>Borrow $100 to $25,000 for 3 to 60 months. Apply in online banking for a checking payout or a certified loan cheque. Monthly payments come from checking.</p></div>
      <div class="service"><h3>Business loans</h3><p>Directors and treasurers borrow for their corporation from $100 up to the business debt limit at a base APR of 9.99%. Money goes to the Treasury Account or a certified loan cheque. Monthly payments come from the Treasury Account. Staff can change a payment plan and rebuild the rest of the schedule.</p></div>
      <div class="service"><h3>Business credit cards</h3><p>Corporations can open Credit Card Business up to $25,000 and Credit Card Business Plus up to $100,000, with company cards for officers, Debit Business cards, full card controls and payments from the Treasury Account.</p></div>
      <div class="service"><h3>Business analytics and cards</h3><p>A 12-month cash flow chart, spending categories, invoice collection, top customers, payroll, vending and debt, plus full controls for every company card.</p></div>
      <div class="service"><h3>HelpDesk</h3><p>Answers to common questions, and a ticket you can send straight to staff from online banking. Credit Card Plus members get priority.</p></div>
    </div>

    <h2>Rates at a glance</h2>
    <div class="rateboard">
      <div class="rb"><p class="k">Freedom Savings</p><p class="v" data-rate="savings">...</p><p class="s">a year. Century Savings pays more</p></div>
      <div class="rb"><p class="k">Freedom Checking</p><p class="v" data-rate="checking">...</p><p class="s">a year</p></div>
      <div class="rb"><p class="k">Credit cards</p><p class="v" data-rate="credit-apr">...</p><p class="s">a year on credit balances</p></div>
      <div class="rb"><p class="k">Card fee</p><p class="v" data-rate="card-fee">...</p><p class="s">each new or replaced card</p></div>
    </div>
    <p style="margin-top:12px;">Interest posts once a day. Monthly checking and savings fees come from your checking account on day 1 of each month.</p>
    <div class="table-wrap">
      <table data-tier-table="types">
        ${TYPE_HEAD}
        <tbody></tbody>
      </table>
    </div>
    <p class="fineprint" data-rates-note>Figures come from the live schedule in the Core.</p>
    <p><a href="/rates">Full rates and fees</a> &middot; <a href="/membership">How account types work</a></p>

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
    ${linkBox("Products", [["/personal", "Personal banking"], ["/business-banking", "Business banking"], ["/emerald-card", "Cards"], ["/borrowing", "Credit cards"], ["/rates", "Rates & Fees"]])}
    ${box("The Union by the numbers", `<p><strong data-stat="notes">...</strong> in Emerald bills outstanding.</p><p><strong data-stat="credit">...</strong> in credit balances outstanding.</p><p class="fineprint">Updated from the Core on each visit.</p>`)}
    ${SIDEBAR_HELP}
  </aside>
</section>`,
});

files["personal.html"] = page({
  title: "Personal banking | Emerald Union of Credit",
  desc: "Freedom Checking, Freedom Plus, Century Checking and savings, the Emerald Card, credit cards, cheques and Emerald bills for members of the Emerald Union of Credit.",
  active: "personal",
  body: `${head("Personal banking", "One membership gives you a checking account, an optional savings account, cards on disks and access to credit. Everything works from a browser or from a Branch computer in the game.", "Personal")}
<section class="wrap layout">
  <div class="prose">
    <h2>Freedom Checking</h2>
    <p>Every membership opens with a Freedom Checking account. It is the account you spend from day to day.</p>
    <ul>
      <li>Interest posts once a day at the Freedom Checking rate.</li>
      <li>Send money to your own accounts, to another member by handle, or to an account number, with a step-by-step wizard.</li>
      <li>Pay with an Emerald Card, a standing payment, or a paper cheque.</li>
      <li>Frozen accounts can still receive money, but cannot send it.</li>
    </ul>

    <h2>Savings account</h2>
    <p>Add a savings account that matches your account type: Freedom Savings, or Century Savings on Century Checking.</p>
    <ul>
      <li>Interest posts once a day on any open savings balance, at the savings rate of your account type.</li>
      <li>Move money between your two accounts at any time, with no fee.</li>
      <li>Century Savings has no monthly savings fee. Other savings accounts pay a monthly savings fee.</li>
    </ul>

    <h2>Account types</h2>
    <ul>
      <li><strong>Freedom Checking.</strong> The standard account type, with Freedom Savings as an optional partner.</li>
      <li><strong>Freedom Plus.</strong> A higher checking and savings rate, and access to Credit Card Plus.</li>
      <li><strong>Century Checking.</strong> The top customer account type, with Century Savings, the highest rates and access to Credit Card Plus.</li>
      <li>Ask for a new account type under Account types in online banking. Staff approve or decline the request.</li>
    </ul>
    <p>See the current rates on <a href="/rates">Rates &amp; Fees</a> and how each type works on <a href="/membership">Account types</a>.</p>

    <h2>Cards</h2>
    <p>Cards are floppy disks. A green disk is an Emerald Card (debit), a blue disk is Credit Card Classic and a gold disk is Credit Card Plus. Write a disk at the Card Desk, then use it with your card PIN at the ATM or at a Pocket POS. See <a href="/emerald-card">Cards</a>.</p>

    <h2>Credit cards</h2>
    <p>Open a credit card from online banking and get your credit at once. No staff approval is needed. Credit Card Classic is the standard blue card and spends up to $5,000. Credit Card Plus is a gold card that goes up to $50,000, and up to $100,000 for Century Checking members. Staff can set a different maximum debt limit for a member when needed. In online banking you can read all your card activity, set card limits and make a statement for any date range. See <a href="/borrowing">Borrowing</a>.</p>

    <h2>Term deposits</h2>
    <p>Put $50 or more into a term deposit for 30, 90, 180, 365, 730 or 1,095 days. Each term has a fixed simple interest rate. Interest is paid with the principal at maturity to your savings account, or to checking when you have no savings account. Term deposits do not renew by themselves. If you close early, half of the interest earned so far is kept as a penalty (a quarter for Century members). A printed certificate costs $5. Before you open a term deposit, use the earnings calculator on the Term deposits page to see the interest, the total payout and what you get if you close early. See <a href="/rates">Rates &amp; Fees</a>.</p>

    <h2>Personal loans</h2>
    <p>Borrow $100 to $25,000 for 3 to 60 months from the Loans page in online banking. The APR depends on your credit score, the amount and the term. Money goes to checking, or you can print a certified loan cheque at an ATM. Monthly payments come from checking. See <a href="/borrowing">Borrowing</a>.</p>

    <h2>Cheques and Emerald bills</h2>
    <ul>
      <li><strong>Cheques.</strong> Paper cheques written by members at an ATM (when the ATM has a printer) or by staff at the cheque desk. A personal cheque can be deposited by anyone who holds it. A certified cheque names the payee and only that payee can deposit it; the money is set aside when the cheque is written. On the Cheques page you can deposit a cheque you received, or cancel one you wrote.</li>
      <li><strong>Emerald bills.</strong> Printed bills in fixed values. ATMs pay them out on cash withdrawals and cash advances. Anyone can redeem a bill on the web page for its full value.</li>
    </ul>

    <h2>Transfers, statements and HelpDesk</h2>
    <ul>
      <li>Transfers run in a wizard: pick the account, pick where the money goes, enter the amount and a memo, then check the details before you send.</li>
      <li>A statement is made each month for every checking and savings account. You can also make a statement for any date range at any time in online banking. Download it as a PDF or CSV file, and download a PDF receipt for any single operation.</li>
      <li>HelpDesk answers common questions. Sign in to send a ticket to staff and read their reply.</li>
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
    <div class="box"><h2 class="box-head">Today's Freedom rates</h2><div class="box-body">
      <p>Savings <strong data-rate="savings">...</strong> a year<br>Checking <strong data-rate="checking">...</strong> a year</p>
      <p class="fineprint">Higher account types pay more. <a href="/rates">All rates and fees</a></p>
    </div></div>
    ${linkBox("More for members", [["/emerald-card", "Cards"], ["/borrowing", "Borrowing"], ["/membership", "Account types"], ["/business-banking", "Business banking"]])}
    ${SIDEBAR_HELP}
  </aside>
</section>`,
});

files["business-banking.html"] = page({
  title: "Business banking | Emerald Union of Credit",
  desc: "Register a corporation with the Emerald Union of Credit for a Treasury Account, officers, company cards, invoices and payroll. Choose a business sector and sell items with linked vending machines.",
  active: "business",
  body: `${head("Business banking", "Register a corporation and run its money from one Treasury Account, with officers, company cards, invoices and payroll under it.", "Business")}
<section class="wrap layout">
  <div class="prose">
    <h2>Treasury Account</h2>
    <p>Every registered corporation gets a Treasury Account on the Business account type. It holds the corporation's money, separate from any member's own accounts.</p>
    <ul>
      <li>Transfers from the Treasury pay officers, companies or members. They do not count toward any member's personal daily limit.</li>
      <li>The Business account type sets the treasury's daily card limit and transfer limit. See the <a href="/rates">Rates &amp; Fees</a> page.</li>
      <li>Business is a staff-set account type for registered corporations. It costs $10.99 a month from the Treasury Account on day 1.</li>
      <li>A Pocket POS pays only into a corporation business account (Treasury Account). It cannot be linked to a personal account.</li>
      <li>Every corporation picks one business sector when it registers: Agriculture and Food, Mining and Resources, Construction and Property, Manufacturing and Crafts, Retail and Trade, Transport and Logistics, Technology and Media, Finance and Professional Services, Health and Education, or Leisure and Entertainment.</li>
    </ul>

    <h2>Business loans</h2>
    <p>A director or treasurer applies for the corporation from the Business, Loans tab in online banking.</p>
    <ul>
      <li>Borrow from $100 up to the business debt limit for a term of 3 to 60 months. A corporation can hold up to 5 active business loans.</li>
      <li>The base APR is 9.99%. Higher applying officer credit scores, Century Checking applying officers and amounts over $25,000 lower it. Amounts under $2,500 and longer terms raise it. The APR is fixed on approval.</li>
      <li>Requests up to $10,000 are approved at once when the applying officer's score is 620 or more and the limit allows. Other requests go to staff review.</li>
      <li>The business debt limit is twice the personal limit for the applying officer's score, capped at $100,000. It counts the principal left on active business loans.</li>
      <li>Money goes to the Treasury Account, or to a certified loan cheque printed by the applying officer at an ATM with a printer. Deposit the cheque to the Treasury Account in Business, Loans.</li>
      <li>Monthly payments come from the Treasury Account with a 14-day grace period. A late payment adds the larger of $10 or 1% of the payment. Early payoff is free. Staff can pause payments for up to 2 months in one calendar year.</li>
      <li>Two missed payments put the loan in default. The corporation is flagged and its Treasury Account is frozen for staff review: it can receive but cannot send. Officers' personal accounts are not frozen. A corporation needs at least one active director.</li>
    </ul>

    <h2>Officers</h2>
    <p>Name the members who may act for the corporation. Officers can move treasury money, open company cards, create invoices and run payroll. Remove an officer when they step down.</p>

    <h2>Business cash management and analytics</h2>
    <p>Directors and treasurers get an Analytics tab with a 12-month cash flow chart, spending by category, a monthly breakdown, invoice collection rate, top customers, payroll, vending and debt totals. Every figure comes from the Treasury Account records.</p>

    <h2>Business credit cards</h2>
    <p>Corporations can open Credit Card Business up to <strong data-rate="business-credit-max">...</strong> on a blue disk, or Credit Card Business Plus up to <strong data-rate="business-cashline-max">...</strong> on a gold disk. A director or treasurer opens the card in Business, Credit Cards and the limit is the corporation credit at once. The balance is paid from the Treasury Account. Directors and treasurers can issue cards on each account to company officers, then manage them in Business, Cards.</p>

    <h2>Company cards</h2>
    <p>Issue a Debit Business card on a green floppy disk against the Treasury Account, a Credit Card Business on a blue disk, or a Credit Card Business Plus on a gold disk. Each card has its own holder and PIN. Directors and treasurers can see the full card details and activity, freeze, replace, change the PIN, set daily limits, turn ExpressPay on or off, unlock and cancel company cards. Company card fees are free. Business credit cards spend from the corporation credit account; Debit Business cards spend from the Treasury Account.</p>

    <h2>Treasury statements</h2>
    <p>Make a Treasury Account statement for any date range at any time from Business, Money. Download it as a PDF or CSV file, or download all activity as CSV.</p>

    <h2>Invoices</h2>
    <p>Create an invoice to another member, with the amount and what it is for. The member pays it from their account in online banking. Void an invoice if it was sent in error.</p>

    <h2>Payroll</h2>
    <p>One payroll run pays a list of members from the Treasury in a single step. Enter one line for each payment, check the total, and run it. Each payment is a normal transfer and appears on the member's history.</p>

    <h2>Vending machines</h2>
    <p>A vending machine is a paired CC:Tweaked computer with a touch screen, best on a 2 by 3 monitor. It shows the items the corporation puts on sale and takes card payments from any Emerald card into the Treasury Account. Each sale lowers the stock and gives the buyer a pickup code, and prints a sales slip when a printer is attached. A short redstone pulse on the back of the computer can drop an item from a dispenser. A vending machine must be linked to a corporation to work. Pair it in Settings as a director or treasurer of the corporation. Manage items, prices and stock in the Business page under the Vending tab.</p>

    <h2>Who can use it</h2>
    <ul>
      <li>Any signed-in member can register a corporation from the business page and pick its business sector.</li>
      <li>The Treasury Account uses the Business account type, at $10.99 a month.</li>
      <li>Invoices, payroll, officers, company cards and vending machines are on the same page.</li>
      <li>Pocket POS units and vending machines link only to a Treasury Account. When you pair one, pick the corporation where you are a director or treasurer.</li>
    </ul>
    <p><a class="btn" href="/app#accounts">Sign in to business banking</a></p>
    <p class="fineprint">The business page is inside online banking. Sign in first, then open Business from the menu.</p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_BUSINESS}
    <div class="box"><h2 class="box-head">Business account type</h2><div class="box-body">
      <p>The Business account type costs $10.99 a month from the Treasury Account. Card and transfer limits come from the live schedule.</p>
      <p><a href="/rates">Rates &amp; Fees</a></p>
    </div></div>
    ${SIDEBAR_HELP}
  </aside>
</section>`,
});

files["rates.html"] = page({
  title: "Rates & Fees | Emerald Union of Credit",
  desc: "Live savings and checking rates, account types, credit card rates, card and cash advance fees charged by the Emerald Union of Credit.",
  active: "rates",
  body: `${head("Rates &amp; Fees", "The schedule the Core uses today. Rates and limits are set by the Union and can change. This page reads them live from the bank's records.", "Rates &amp; Fees")}
<section class="wrap layout">
  <div class="prose">
    <div class="noticebar">Every figure on this page comes from the live schedule in the Core. If the Union changes a rate, the new figure shows here at once.</div>

    <h2>Interest rates</h2>
    <div class="rateboard">
      <div class="rb"><p class="k">Freedom Savings</p><p class="v" data-rate="savings">...</p><p class="s">a year</p></div>
      <div class="rb"><p class="k">Freedom Checking</p><p class="v" data-rate="checking">...</p><p class="s">a year</p></div>
      <div class="rb"><p class="k">Credit cards</p><p class="v" data-rate="credit-apr">...</p><p class="s">a year</p></div>
      <div class="rb"><p class="k">Transfer fee</p><p class="v" data-rate="transfer-fee">...</p><p class="s">of each transfer</p></div>
    </div>
    <p style="margin-top:12px;">Interest is worked out daily on the balance and posted once a day. Each account type has its own checking and savings rate. Credit is charged differently, as described below.</p>

    <h2>Account types</h2>
    <div class="table-wrap">
      <table data-tier-table="types">
        ${TYPE_HEAD}
        <tbody></tbody>
      </table>
    </div>
    <p class="fineprint" data-rates-note>Figures come from the live schedule in the Core.</p>
    <p>Monthly fees come from your checking account on day 1 of each month. The savings monthly fee comes from your savings account, and is free on Century Savings.</p>

    <h2>Limits by account type</h2>
    <div class="table-wrap">
      <table data-tier-table="limits">
        ${LIMIT_HEAD}
        <tbody></tbody>
      </table>
    </div>

    <h2>Fees</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Service</th><th>Fee today</th></tr></thead>
        <tbody>
          <tr><td>Transfer to another account or member</td><td data-rate="transfer-fee">...</td></tr>
          <tr><td>Monthly checking fee</td><td>Shown for each account type above</td></tr>
          <tr><td>Monthly savings fee</td><td>Shown for each account type above</td></tr>
          <tr><td>Card fee (new card or replacement)</td><td data-rate="card-fee">...</td></tr>
          <tr><td>Credit Card Plus replacement</td><td>Free</td></tr>
          <tr><td>Credit Card Plus monthly fee</td><td data-rate="credit-plus-fee">... from checking on day 1</td></tr>
          <tr><td>Credit Card Plus maximum limit (Freedom Plus / Century)</td><td data-rate="credit-plus-max">... / <span data-rate="credit-plus-century-max">...</span></td></tr>
          <tr><td>Credit Card Business maximum limit</td><td data-rate="business-credit-max">...</td></tr>
          <tr><td>Credit Card Business Plus maximum limit</td><td data-rate="business-cashline-max">...</td></tr>
          <tr><td>Cash advance fee</td><td data-rate="cash-advance-fee">... of the advance, minimum <span data-rate="cash-advance-min">...</span></td></tr>
          <tr><td>Late credit card payment</td><td data-rate="credit-late-fee">...</td></tr>
          <tr><td>Rush cheque</td><td data-rate="rush-cheque-fee">...</td></tr>
          <tr><td>Returned payment</td><td data-rate="returned-payment-fee">...</td></tr>
        </tbody>
      </table>
    </div>
    <p>Writing and depositing cheques, redeeming Emerald bills, standing payments, statements and receipts, freezing or cancelling a card, and bank charges on Emerald bills carry no fee. If the Union adds a fee, it is listed on this page.</p>

    <h2>Emerald bills in circulation</h2>
    <p>Emerald bills are printed in these values: <strong data-rate="note-denominations">...</strong>. Bills come only from ATMs (cash withdrawals and cash advances) and are redeemed on the web for their full value.</p>

    <h2>Credit cards and cash advances</h2>
    <ul>
      <li>All credit cards share one APR. The APR is the yearly rate.</li>
      <li>Credit Card Classic is the standard card with a limit up to <strong data-rate="credit-card-max">...</strong>. Credit Card Plus is up to <strong data-rate="credit-plus-max">...</strong>, and up to <strong data-rate="credit-plus-century-max">...</strong> for Century Checking. It is open to Freedom Plus and Century Checking members.</li>
      <li>Credit Card Business is a corporation credit card up to <strong data-rate="business-credit-max">...</strong>, and Credit Card Business Plus is up to <strong data-rate="business-cashline-max">...</strong>. Both are paid from the Treasury Account.</li>
      <li>Staff can set a different maximum debt limit for a member based on their credit score when needed.</li>
      <li>Open a credit card in online banking. The limit you choose is your credit at once. No staff approval is needed.</li>
      <li>Once a month, on your statement day, the Union makes a statement with the balance, a minimum payment and a due date 21 days later.</li>
      <li>The minimum payment is the larger of $10.00 or 5% of the statement balance.</li>
      <li>A late payment adds the late fee to your balance. If the balance is not paid in full by the due date, interest is charged on the unpaid part at one twelfth of the APR.</li>
      <li>A cash advance at the ATM adds the cash advance fee to your credit balance, and interest starts that day.</li>
    </ul>
    <p>Questions about a figure? See <a href="/helpdesk">HelpDesk</a> or <a href="/contact">Contact</a>.</p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_OPEN}
    ${linkBox("More on rates", [["/membership", "How account types work"], ["/borrowing", "Credit cards"], ["/emerald-card", "Cards"], ["/helpdesk", "HelpDesk"]])}
    <div class="box"><h2 class="box-head">Rates can change</h2><div class="box-body"><p>The Union sets rates and fees and may change them. The schedule on this page is the one in force now.</p></div></div>
    ${SIDEBAR_HELP}
  </aside>
</section>`,
});

files["membership.html"] = page({
  title: "Membership and account types | Emerald Union of Credit",
  desc: "How membership works at the Emerald Union of Credit, and how Freedom Checking, Freedom Plus, Century Checking and Business account types change your rates, fees and limits.",
  active: "membership",
  body: `${head("Membership and account types", "Every member belongs to the Union. Your account type sets your rates, fees and limits. You can ask to change it at any time.", "Account types")}
<section class="wrap layout">
  <div class="prose">
    <h2>Joining</h2>
    <ol class="steps">
      <li>Open an account with a handle and a password of at least 10 characters. An email address is optional.</li>
      <li>Your membership starts at once with a Freedom Checking account on the Freedom Checking account type.</li>
      <li>Sign in to add a savings account, move money and download statements.</li>
      <li>Ask at the Card Desk for an Emerald Card on a green disk when you need one.</li>
    </ol>
    <p><a class="btn gold" href="/open">Open an account</a></p>

    <h2>Account types</h2>
    <p>Account types are not tiers you climb by balance. You choose the one that fits you, and staff approve a change.</p>
    <ul>
      <li><strong>Freedom Checking.</strong> The standard account type. Comes with an optional Freedom Savings account.</li>
      <li><strong>Freedom Plus.</strong> A higher checking and savings rate, and access to Credit Card Plus. Comes with an optional Freedom Savings account.</li>
      <li><strong>Century Checking.</strong> The top customer account type, with the highest rates and free Century Savings. Comes with an optional Century Savings account.</li>
      <li><strong>Business.</strong> For registered corporations and their Treasury Account. $10.99 a month from the Treasury Account.</li>
    </ul>
    <div class="table-wrap">
      <table data-tier-table="types">
        ${TYPE_HEAD}
        <tbody></tbody>
      </table>
    </div>
    <p class="fineprint" data-rates-note>Figures come from the live schedule in the Core.</p>

    <h2>How to change your account type</h2>
    <ul>
      <li>Open Accounts in online banking and send a request under Account types.</li>
      <li>Staff approve or decline the request and can add a note. You can withdraw a pending request.</li>
      <li>When a request is approved, your checking and savings accounts are renamed with the new account type. Your account numbers stay the same.</li>
      <li>A member of staff can also set your account type for you.</li>
      <li>The Business account type belongs to registered corporations and is set by staff.</li>
    </ul>

    <h2>What an account type sets</h2>
    <ul>
      <li><strong>Rates.</strong> Checking and savings APR for your accounts.</li>
      <li><strong>Monthly fees.</strong> A checking fee, and a savings fee except on Century Savings.</li>
      <li><strong>Limits.</strong> Transfers a day and debit card spending a day.</li>
      <li><strong>Credit Card Plus.</strong> Only Freedom Plus and Century Checking members can open it. The limit goes up to $50,000, and up to $100,000 for Century Checking. Staff can set a different maximum debt limit when needed.</li>
      <li><strong>Credit Card Business and Credit Card Business Plus.</strong> Registered corporations can open Credit Card Business up to $25,000 or Credit Card Business Plus up to $100,000, paid from the Treasury Account.</li>
    </ul>
    <p>Transfers from a corporation's Treasury Account do not count toward a member's daily limit.</p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_OPEN}
    ${linkBox("Members", [["/personal", "Personal banking"], ["/emerald-card", "Cards"], ["/borrowing", "Borrowing"], ["/rates", "Rates & Fees"]])}
    <div class="box"><h2 class="box-head">Start at Freedom</h2><div class="box-body"><p>New members start on Freedom Checking. Ask for Freedom Plus or Century Checking under Account types when you want more.</p></div></div>
    ${SIDEBAR_HELP}
  </aside>
</section>`,
});

files["emerald-card.html"] = page({
  title: "Cards on floppy disks | Emerald Union of Credit",
  desc: "The Emerald Card, Credit Card Classic, Credit Card Plus, Credit Card Business, Credit Card Business Plus and Debit Business cards from the Emerald Union of Credit live on floppy disks.",
  active: "card",
  body: `${head("Cards on floppy disks", "Every card is a floppy disk in the game: green for Emerald Card and Debit Business, blue for Credit Card Classic and Credit Card Business, and gold for Credit Card Plus and Credit Card Business Plus. Write a disk at the Card Desk.", "Cards")}
<section class="wrap layout">
  <div class="prose">
    <h2>Three disks, three cards</h2>
    <ul>
      <li><strong>Green disk: Emerald Card (debit).</strong> Spends from your checking account. Put the disk in the ATM with your PIN to sign in and use the ATM.</li>
      <li><strong>Blue disk: Credit Card.</strong> Spends up to your credit limit, up to $5,000. At the ATM a credit disk only offers a cash advance.</li>
      <li><strong>Gold disk: Credit Card Plus.</strong> Up to $50,000, and up to $100,000 for Century Checking members. At the ATM it only offers a cash advance, with no daily limit.</li>
      <li><strong>Business cards.</strong> Companies issue green Debit Business cards on the Treasury Account, blue Credit Card Business cards and gold Credit Card Business Plus cards to company officers. Directors and treasurers can see full card details, open card activity, freeze, replace, change the PIN, set daily limits, turn ExpressPay on or off, unlock and cancel company cards in Business, Cards.</li>
    </ul>

    <h2>Writing a disk</h2>
    <p>Put a clean floppy disk in the Card Desk computer at a Branch. Sign in, pick your card and the computer writes your card key on the disk at once. The Card Desk can also replace a lost card and write the new disk in the same step. Each disk holds a random card key, and the card PIN is needed for every use. Writing a new disk for a card stops the old disk working.</p>
    <p>You can also see your card number, expiry and CVV on the Cards page in online banking.</p>

    <h2>Paying in shops</h2>
    <p>A Pocket POS links only to a corporation business account. It reads the disk and asks for the card PIN. All three card kinds work at a Pocket POS: debit spends from the corporation's Treasury Account, credit and Credit Card Business Plus add to the credit balance.</p>

    <h2>Cash advances</h2>
    <p>Take a credit disk to the ATM, enter the PIN and pick Cash advance. The ATM pays out Emerald bills, and the amount must fit the bill values. The printer must be attached and hold paper. A cash advance fee of <strong data-rate="cash-advance-fee">...</strong> applies, minimum <strong data-rate="cash-advance-min">...</strong>, and interest starts that day.</p>

    <h2>Fees and replacement</h2>
    <ul>
      <li><strong>Card fee.</strong> <strong data-rate="card-fee">...</strong> from your checking account each time a card is made or replaced. Company cards and Credit Card Plus replacement are free.</li>
      <li><strong>Credit Card Plus replacement.</strong> Free, though a cash advance fee still applies.</li>
      <li><strong>Control.</strong> Freeze a card to stop spending, cancel it for good, change the PIN, set daily limits, turn ExpressPay on or off, unlock it or replace it on the Cards page. Open Activity on any card to read its recent payments.</li>
    </ul>

    <h2>Limits by account type</h2>
    <div class="table-wrap">
      <table data-tier-table="limits">
        ${LIMIT_HEAD}
        <tbody></tbody>
      </table>
    </div>
    <p class="fineprint" data-rates-note>Figures come from the live schedule in the Core.</p>

    <h2>Safety</h2>
    <ul>
      <li>Never share your PIN or card number. The Union never asks for them.</li>
      <li>When you sign in with a card, only sign in at the Union's own address.</li>
      <li>Freeze a card as soon as you think someone else has it, and write a new disk.</li>
    </ul>
    <p><a class="btn" href="/app#cards">Go to Cards</a> <a class="btn ghost" href="/signin">Sign in first</a></p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_OPEN}
    ${linkBox("Cards and credit", [["/app#cards", "Cards page"], ["/borrowing", "Borrowing"], ["/rates", "Rates & Fees"], ["/security", "Security"]])}
    ${SIDEBAR_HELP}
  </aside>
</section>`,
});

import { morePages } from "./site_pages2.mjs";
Object.assign(files, morePages({ page, head, box, linkBox, loginForm, SIDEBAR_HELP, SIDEBAR_OPEN }));

for (const [name, html] of Object.entries(files)) fs.writeFileSync(`${OUT}/${name}`, html);
console.log("wrote", Object.keys(files).length, "pages");
