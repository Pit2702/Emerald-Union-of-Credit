export function morePages({ page, head, box, linkBox, loginForm, SIDEBAR_HELP, SIDEBAR_OPEN }) {
  const files = {};
  const LIMIT_HEAD = '<thead><tr><th>Account type</th><th class="num">Debit card a day</th><th class="num">Transfers a day</th></tr></thead>';

  files["borrowing.html"] = page({
    title: "Borrowing, Personal Loans and Credit Cards | Emerald Union of Credit",
    desc: "How borrowing works at the Emerald Union of Credit: personal loans, Credit Card Classic, Credit Card Plus, monthly statements, late fees, cash advances and the credit score.",
    active: "borrowing",
    body: `${head("Borrowing", "Open a credit card from online banking and get your credit at once. Spend with a blue Credit Card Classic or a gold Credit Card Plus, then pay it back on a monthly schedule.", "Borrowing")}
<section class="wrap layout">
  <div class="prose">
    <h2>Two credit cards</h2>
    <ul>
      <li><strong>Credit Card Classic (blue disk).</strong> The standard card, open to every member, up to <strong data-rate="credit-card-max">...</strong>. Spend at a Pocket POS, or take a cash advance at the ATM.</li>
      <li><strong>Credit Card Plus (gold disk).</strong> Up to <strong data-rate="credit-plus-max">...</strong>, and up to <strong data-rate="credit-plus-century-max">...</strong> for Century Checking members. Open to Freedom Plus and Century Checking members. Costs <strong data-rate="credit-plus-fee">...</strong> a month from your checking account, gives priority HelpDesk, has no daily cash advance limit and free card replacement. Staff can set a different maximum debt limit for a member when needed.</li>
      <li>You can hold both Credit Card Classic and Credit Card Plus at the same time.</li>
      <li>Both share the same APR: <strong data-rate="credit-apr">...</strong> a year.</li>
    </ul>

    <h2>How to get credit</h2>
    <ol class="steps">
      <li>Open Credit Cards in online banking and pick Credit Card Classic or Credit Card Plus.</li>
      <li>Enter the credit limit you want, up to the card maximum for your account type.</li>
      <li>Submit the form. Your credit card is open at once with that limit as your credit. No staff approval is needed.</li>
      <li>Make a card for the credit account on the Cards page. A card fee of <strong data-rate="card-fee">...</strong> comes from your checking account. Then write a disk at the Card Desk.</li>
    </ol>

    <h2>Statements and payments</h2>
    <ul>
      <li><strong>Statements.</strong> Once a month, on your statement day, the Union makes a statement with the balance, a minimum payment and a due date 21 days later. You can also make a statement for any date range at any time in online banking.</li>
      <li><strong>Minimum payment.</strong> The larger of $10.00 or 5% of the statement balance. You can pay more, or the whole balance, at any time.</li>
      <li><strong>Late fee.</strong> If the full statement balance is not paid by the due date, <strong data-rate="credit-late-fee">...</strong> is added to your balance.</li>
      <li><strong>Interest.</strong> If the balance is not paid in full by the due date, interest is charged on the unpaid part at one twelfth of the APR.</li>
      <li><strong>Payments.</strong> Pay from your checking or savings account on the Credit page. Every payment gives you a PDF receipt.</li>
    </ul>

    <h2>Personal loans</h2>
    <ul>
      <li>Borrow <strong>$100 to $25,000</strong> for 3, 6, 12, 18, 24, 36, 48 or 60 months. You can hold up to 3 active personal loans.</li>
      <li>The APR depends on your credit score, the amount and the term. A member with a higher score pays a lower rate.</li>
      <li>Apply on the Loans page in online banking. Credify decides at once when the amount is within the automatic limit and your total debt limit. Other requests go to staff review. Staff can approve the amount requested or a lower amount, or decline the request.</li>
      <li>Members with a credit score below 520 are declined at once. The total debt limit grows with your credit score.</li>
      <li>The money goes to your checking account, or you can print a certified loan cheque at an ATM with a printer. Interest starts when the cheque is printed. Deposit the cheque to checking in online banking or at an ATM.</li>
      <li>Monthly payments come from checking on the same day each month. A payment up to 7 days after the due date is not late. A late payment adds the larger of $15 or 2% of the payment, and lowers your credit score by 25 points.</li>
      <li>Two missed payments put the loan in default. Checking and savings accounts are frozen for staff review. Staff can clear the default after review and can change the payment plan. A new plan rebuilds the rest of the schedule from the next due date. A default lowers your credit score by 50 points.</li>
      <li>Staff can raise or lower your maximum debt limit after a credit score review. Your Loans page shows when a staff override is in use.</li>
      <li>You can pay extra or pay off the loan early from the Loans page. An early payoff costs $50, or is free for Century members. Six on-time payments raise your credit score by 2 points; an early payoff raises it by 5 points.</li>
    </ul>

    <h2>Business loans</h2>
    <ul>
      <li>A director or treasurer applies for a corporation from Business, Loans in online banking. Borrow from <strong>$100</strong> up to the business debt limit for 3, 6, 12, 18, 24, 36, 48 or 60 months. A corporation can hold up to 5 active business loans.</li>
      <li>The base APR is <strong>9.99%</strong>. It uses the applying officer's credit score with smaller changes than a personal loan: higher scores lower the rate, and a Century Checking applying officer gets an extra 2% off. Amounts over $25,000 lower the rate by 1%; amounts under $2,500 raise it by 1%. Longer terms raise the rate. The APR is fixed on approval.</li>
      <li>Requests up to $10,000 are approved at once when the applying officer's score is 620 or more and the limit allows. Other requests go to staff review. Staff can approve the amount requested or a lower amount, or decline the request.</li>
      <li>The business debt limit is twice the personal limit for the applying officer's score, capped at $100,000. It counts the principal left on active business loans.</li>
      <li>The money goes to the corporation Treasury Account, or to a certified loan cheque printed by the applying officer at an ATM with a printer. Interest starts when the cheque is printed. Deposit the cheque to the Treasury Account in Business, Loans.</li>
      <li>Monthly payments come from the Treasury Account. A payment up to 14 days after the due date is not late. A late payment adds the larger of $10 or 1% of the payment. Early payoff is free. Staff can pause payments for up to 2 months in one calendar year, change the payment plan, or set a different maximum debt limit for the applying officer.</li>
      <li>Two missed payments put the loan in default. The corporation is flagged and its Treasury Account is frozen for staff review: it can receive money but cannot send it. Officers' personal accounts are not frozen. Staff can clear the default after review. A corporation needs at least one active director.</li>
    </ul>

    <h2>Cash advances</h2>
    <ul>
      <li>Put a blue or gold disk in the ATM, enter the PIN and pick Cash advance. Credit disks at the ATM only offer a cash advance.</li>
      <li>The ATM pays out Emerald bills, and the amount must fit the bill values. The printer must be attached and hold paper.</li>
      <li>A cash advance fee of <strong data-rate="cash-advance-fee">...</strong> applies, minimum <strong data-rate="cash-advance-min">...</strong>. It is added to your credit balance.</li>
      <li>Interest on a cash advance starts that day, not at the statement.</li>
    </ul>

    <h2>Limits by account type</h2>
    <div class="table-wrap">
      <table data-tier-table="limits">
        ${LIMIT_HEAD}
        <tbody></tbody>
      </table>
    </div>
    <p class="fineprint" data-rates-note>Figures come from the live schedule in the Core.</p>

    <h2>Your credit score</h2>
    <p>Every member has a credit score from 300 to 850. A new member starts at 600. The score is checked at each statement and moves with the result:</p>
    <ul>
      <li>Paying the statement in full by the due date raises the score.</li>
      <li>Paying the minimum, or paying late, lowers it.</li>
      <li>The score is shown on the Credit page in online banking.</li>
    </ul>

    <h2>Borrow with care</h2>
    <p>Credit is a loan, not extra income. Interest is charged on what you do not pay back by the due date. Borrow only what you can repay from your next income, and pay the full statement whenever you can.</p>

    <h2>Ready to apply?</h2>
    <p><a class="btn" href="/app#credit">Go to Credit</a> <a class="btn ghost" href="/signin">Sign in first</a></p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_OPEN}
    ${linkBox("Credit", [["/emerald-card", "Cards"], ["/app#credit", "Credit page"], ["/rates", "Rates & Fees"], ["/helpdesk", "HelpDesk with credit"]])}
    <div class="box"><h2 class="box-head">Due dates</h2><div class="box-body"><p>A statement is due 21 days after it is made. Interest is charged only on the part still unpaid after that date.</p></div></div>
    ${SIDEBAR_HELP}
  </aside>
</section>`,
  });

  files["security.html"] = page({
    title: "Security | Emerald Union of Credit",
    desc: "How the Emerald Union of Credit protects member accounts: password hashing, two-step sign-in, paired game computers, a hash-chained ledger and card controls.",
    active: "",
    body: `${head("Security", "How the Union protects your account, your cards and the bank's records, and what you can do to keep them safe.", "Security")}
<section class="wrap layout">
  <div class="prose">
    <h2>Passwords and sign-in</h2>
    <ul>
      <li>Passwords are never stored as text. The Core keeps a one-way scrypt hash of each password.</li>
      <li>Your session lives in one cookie, marked HttpOnly and SameSite. On the live site it is sent over HTTPS only.</li>
      <li>Repeated wrong sign-in tries are slowed down with rate limits.</li>
    </ul>

    <h2>Two-step codes</h2>
    <ul>
      <li>Members can add a two-step code (TOTP) from an authenticator app under Settings in online banking. After that, sign-in asks for your password and a fresh 6-digit code.</li>
      <li>Staff sign-in always needs the 6-digit code as well as the password.</li>
      <li>The Union never asks for a code or a password by message.</li>
    </ul>

    <h2>Cards, disks and accounts</h2>
    <ul>
      <li>Cards live on floppy disks. Each disk holds a random card key, and the card PIN is needed for every use.</li>
      <li>A disk can be written again at the Card Desk. Writing a new disk for a card stops the old disk working.</li>
      <li>Freeze or cancel a card at any time from the Cards page. A frozen card cannot spend; the account behind it is not touched.</li>
      <li>A staff member can freeze or close an account. A frozen account can still receive money but cannot send it.</li>
      <li>Member accounts cannot go below zero.</li>
    </ul>

    <h2>Game computers</h2>
    <ul>
      <li>ATMs, Pocket POS units, Card Desks, cheque desks and dashboards never hold your password. Each one is paired with the Core and gets its own device key.</li>
      <li>A bank computer is approved in the staff console with a one-time code. A Pocket POS is approved by a signed-in corporation officer, who picks the corporation business account it will pay into.</li>
      <li>Staff can see every paired device, suspend one to stop it at once, send it a software update, or revoke it if it is lost or misused.</li>
    </ul>

    <h2>The books</h2>
    <ul>
      <li>Every balance change is a balanced posting that adds up to zero.</li>
      <li>Each posting is linked by a hash to the one before it. If any old entry were changed, the chain check would fail.</li>
      <li>Staff can verify the ledger and read the audit log at any time.</li>
    </ul>

    <h2>What we ask of you</h2>
    <ul>
      <li>Use a password you do not use anywhere else, of at least 10 characters.</li>
      <li>Add a two-step code, especially if you hold a large balance.</li>
      <li>Sign in only at the Union's own address, and never through a link someone sent you.</li>
      <li>Freeze a card at once if you think someone else has it, and write a new disk.</li>
    </ul>
  </div>
  <aside class="sidebar">
    ${linkBox("Help and policies", [["/helpdesk", "HelpDesk"], ["/contact", "Contact"], ["/legal", "Legal"], ["/about", "About the Union"]])}
    <div class="box"><h2 class="box-head">Lost card disk?</h2><div class="box-body"><p>Sign in and freeze the card on the Cards page. Then ask for a replacement card and write a new disk at the Card Desk.</p></div></div>
    ${SIDEBAR_HELP}
  </aside>
</section>`,
  });

  files["about.html"] = page({
    title: "About the Union | Emerald Union of Credit",
    desc: "The Emerald Union of Credit is a member-owned bank for a Minecraft server, built on CC:Tweaked computers with its books kept on the EUC Core.",
    active: "about",
    body: `${head("About the Union", "The Emerald Union of Credit is a member-owned bank for a Minecraft server. It runs on the EUC Core, outside the game.", "About")}
<section class="wrap layout">
  <div class="prose">
    <h2>What the Union is</h2>
    <p>The Emerald Union of Credit is a credit union: the members own it, and every account is a share in it. It takes deposits, keeps them safe, pays interest, lends to members and serves businesses, all inside one game world.</p>

    <h2>Where the books live</h2>
    <p>The bank's records live on the EUC Core, a Node.js service with a PostgreSQL database, on its own server. The Core stays up when the Minecraft server is off. Accounts, interest, statements and cards keep working, and members can sign in to the web pages at any hour.</p>

    <h2>How money moves</h2>
    <ul>
      <li>Every balance change is a balanced posting with two or more entries that sum to zero.</li>
      <li>Postings are chained by hash so that changes to old records are caught.</li>
      <li>The web pages and the in-game computers share the same database. One record serves them all.</li>
    </ul>

    <h2>The parts of the Union</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Part</th><th>Where it runs</th><th>What it does</th></tr></thead>
        <tbody>
          <tr><td>EUC Core</td><td>Hosted server</td><td>Accounts, interest, statements, cards, credit, the ledger and this website.</td></tr>
          <tr><td>Branch computer</td><td>Minecraft, CC:Tweaked</td><td>Links the ATMs, Pocket POS units, Card Desks, cheque desks and boards to the Core.</td></tr>
          <tr><td>ATMs</td><td>Minecraft, CC:Tweaked</td><td>Debit sign-in with a green disk, cash withdrawal in printed Emerald bills, cash advances with a blue or gold credit disk, and cheque writing and deposit.</td></tr>
          <tr><td>Pocket POS</td><td>Minecraft, CC:Tweaked</td><td>Card payments in shops into a corporation business account, with any card disk and the card PIN.</td></tr>
          <tr><td>Card Desk</td><td>Minecraft, CC:Tweaked</td><td>Writes a card key on a floppy disk in one step, and replaces a lost card and writes the new disk.</td></tr>
          <tr><td>Cheque desk</td><td>Minecraft, CC:Tweaked</td><td>Writes paper cheques and card disks for members, and answers HelpDesk tickets. It does not print bills.</td></tr>
          <tr><td>Public dashboard</td><td>In game or a monitor</td><td>Shows members, deposits, bills and credit outstanding, and the account type table.</td></tr>
        </tbody>
      </table>
    </div>

    <h2>Members</h2>
    <p>Members open accounts for themselves, choose an account type, hold cards on disks and credit lines, keep paper cheques and Emerald bills, and can register a corporation for business banking. See <a href="/membership">Account types</a> and <a href="/rates">Rates &amp; Fees</a>.</p>

    <h2>Staff</h2>
    <p>Staff work in the staff console and at the Branch. They approve bank computers and account type requests, set account types, freeze or close accounts, write cheques, suspend, update, pair again or revoke bank computers, answer HelpDesk tickets, and check the ledger. See the <a href="/staff">staff console</a>.</p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_OPEN}
    ${linkBox("About the Union", [["/rates", "Rates &amp; Fees"], ["/membership", "Account types"], ["/security", "Security"], ["/legal", "Legal"], ["/contact", "Contact"]])}
    ${SIDEBAR_HELP}
  </aside>
</section>`,
  });

  files["help.html"] = page({
    title: "HelpDesk | Emerald Union of Credit",
    desc: "HelpDesk answers common questions about Emerald Union of Credit account types, transfers, cards on disks, credit cards, cash advances, paper cheques, statements and game computers.",
    active: "helpdesk",
    body: `${head("HelpDesk", "Answers to the questions members ask most. Sign in to send a ticket straight to staff from the HelpDesk page in online banking.", "HelpDesk")}
<section class="wrap layout">
  <div class="prose">
    <div class="noticebar">Need a person? <a href="/signin">Sign in</a>, open HelpDesk and send a ticket. Staff answer in the staff console. Credit Card Plus members get priority.</div>

    <h2>Your account</h2>
    <dl class="faq">
      <dt>How do I open an account?</dt>
      <dd>Go to <a href="/open">Open an account</a>, choose a handle and a password of at least 10 characters, and submit the form. An email address is optional. Your Freedom Checking account opens at once. Add Freedom Savings from the Accounts page whenever you like.</dd>
      <dt>I forgot my password. Can I reset it?</dt>
      <dd>There is no self-service reset yet. Speak to a member of staff. They can help you from the staff console.</dd>
      <dt>How do I add a two-step code?</dt>
      <dd>Sign in, open Settings and follow the two-step sign-in steps. You need an authenticator app on your phone or computer. Keep the setup key somewhere safe.</dd>
      <dt>Why does my balance not match what I expected?</dt>
      <dd>Open Statements in online banking. Account activity lists every posting with its date, amount and the balance after it. Interest is posted once a day, and monthly fees come out on day 1.</dd>
    </dl>

    <h2>Account types and interest</h2>
    <dl class="faq">
      <dt>What are the account types?</dt>
      <dd>Freedom Checking, Freedom Plus and Century Checking, each with an optional savings account, plus Business for corporations. Each type sets its own checking and savings rate, monthly fees, limits and access to Credit Card Plus. See <a href="/membership">Account types</a>.</dd>
      <dt>How do I change my account type?</dt>
      <dd>Open Accounts in online banking and send a request under Account types. Staff approve or decline it. Your checking and savings accounts are renamed with the new type, and your account numbers stay the same.</dd>
      <dt>How is interest paid?</dt>
      <dd>Once a day, on each open account with a balance, at the checking or savings rate of your account type. See <a href="/rates">Rates &amp; Fees</a> for today's figures.</dd>
      <dt>What are the monthly fees?</dt>
      <dd>Each account type has a monthly checking fee and a monthly savings fee. Century Savings has no savings fee. Fees come from your accounts on day 1 of each month. The figures in force are on the <a href="/rates">Rates &amp; Fees</a> page.</dd>
    </dl>

    <h2>Transfers and payments</h2>
    <dl class="faq">
      <dt>How do I send money?</dt>
      <dd>Open Transfers in online banking. The wizard asks for the account that sends, where the money goes (your own account, a member handle or an account number), the amount and a memo, then shows the details for you to check before you confirm. You get a link to a PDF receipt.</dd>
      <dt>Why did my transfer fail with a daily limit message?</dt>
      <dd>Transfers from your own accounts are limited by account type for each UTC day. The message shows your limit. Transfers from a corporation's Treasury do not count toward a member's limit.</dd>
      <dt>What is a standing payment?</dt>
      <dd>A fixed transfer that repeats on a timer. Set it up under Transfers and stop it there whenever you like. If a payment cannot be made, it is marked as failed and does not use up its remaining count.</dd>
      <dt>Can I download my statement?</dt>
      <dd>Yes. Open Statements, pick an account, and download the monthly statement as a PDF or CSV file. You can also pick any date range and make a statement at once. Every single entry also has a receipt PDF. Business treasuries can make statements for any date range in Business, Money.</dd>
    </dl>

    <h2>Cards, disks and cash advances</h2>
    <dl class="faq">
      <dt>What are card disks?</dt>
      <dd>Cards are floppy disks. A green disk is an Emerald Card (debit), a blue disk is Credit Card Classic and a gold disk is Credit Card Plus. Write a disk at the Card Desk. Each disk holds a random card key, and the card PIN is needed for every use.</dd>
      <dt>How do I sign in at the ATM?</dt>
      <dd>Put your green debit disk in the ATM and enter your card PIN. Credit disks (blue or gold) only offer Cash advance at the ATM.</dd>
      <dt>How does a cash advance work?</dt>
      <dd>Put a blue or gold disk in the ATM, enter the PIN and pick Cash advance. The printer pays out Emerald bills, and the amount must fit the bill values. A fee of 5% applies, minimum $10, and interest starts that day.</dd>
      <dt>Why was my card payment refused?</dt>
      <dd>Check that the card is not frozen or cancelled, that the disk holds the current card key, that the account has enough money (or credit is available), and that the payment is within your account type's daily card limit. A Pocket POS also needs the right card PIN.</dd>
      <dt>How much does a card cost?</dt>
      <dd>Each new or replaced card costs $15 from your checking account. Credit Card Plus replacement is free, and company card fees are free. You can see card activity, set a daily limit, change the PIN, replace, freeze, unlock or cancel a card on the Cards page. Directors and treasurers can do the same for company cards.</dd>
      <dt>How do I pay my credit card?</dt>
      <dd>Open Credit in online banking, enter the amount and pick the account to pay from. Paying the full statement by the due date avoids interest and the late fee. The minimum payment is the larger of $10.00 or 5% of the statement balance.</dd>
      <dt>What is Credit Card Plus?</dt>
      <dd>A gold-disk credit card up to <strong data-rate="credit-plus-max">...</strong>, and up to <strong data-rate="credit-plus-century-max">...</strong> for Century Checking members. It costs $29.99 a month from your checking account, has no daily cash advance limit, free card replacement and priority HelpDesk. Open it on the Credit Cards page.</dd>
      <dt>What are Credit Card Business and Credit Card Business Plus?</dt>
      <dd>Credit cards for a corporation. A director or treasurer opens Credit Card Business up to <strong data-rate="business-credit-max">...</strong> on a blue disk, or Credit Card Business Plus up to <strong data-rate="business-cashline-max">...</strong> on a gold disk, in Business, Credit Cards. The limit is the credit at once and the balance is paid from the Treasury Account. Directors and treasurers can issue cards on the account to company officers, then manage them in Business, Cards.</dd>
      <dt>What does my credit score do?</dt>
      <dd>The score runs from 300 to 850 and starts at 600. Paying statements in full and on time raises it; paying late lowers it. On-time loan payments raise it, and missed or defaulted loans lower it. It is shown on the Credit and Loans pages.</dd>
      <dt>How do term deposits work?</dt>
      <dd>Open a term deposit on the Term deposits page from $50 for 30 days to 3 years. The rate is fixed for the term. Interest and principal are paid to your savings account at maturity, or to checking if you have no savings account. Term deposits do not renew by themselves. Closing early keeps 50% of the interest earned as a penalty (25% for Century members). A printed certificate costs $5. Use the earnings calculator on the Term deposits page to see the interest and the total payout before you open one.</dd>
      <dt>How do personal loans work?</dt>
      <dd>Apply on the Loans page for $100 to $25,000 over 3 to 60 months. Monthly payments come from checking, with a 7-day grace period. A late payment adds the larger of $15 or 2% of the payment. Two missed payments put the loan in default and freeze checking and savings for staff review. You can pay extra or pay off early; an early payoff fee is $50, free for Century members. See <a href="/borrowing">Borrowing</a>.</dd>
      <dt>How do business loans work?</dt>
      <dd>A director or treasurer applies on the Business, Loans tab for a corporation. The base APR is 9.99% and depends on the applying officer's credit score, amount and term. Money goes to the Treasury Account or a certified loan cheque, and monthly payments come from the Treasury Account with a 14-day grace period. Two missed payments put the loan in default, flag the corporation and freeze its Treasury Account for staff review. Officers' personal accounts are not frozen. See <a href="/borrowing">Borrowing</a>.</dd>
    </dl>

    <h2>Cheques, notes and business</h2>
    <dl class="faq">
      <dt>How does a cheque work?</dt>
      <dd>Cheques are paper items. Any member can write a cheque at the ATM (the ATM needs a printer); staff can also write one at the cheque desk. A personal cheque can be deposited by anyone who holds it. A certified cheque names the payee, and only that payee can deposit it; the money is set aside from the writer's account when the cheque is written, and returned if the cheque is cancelled or expires. On the Cheques page you can deposit a cheque you received, or cancel one you wrote. A cheque expires 180 days after it is written.</dd>
      <dt>How do Emerald bills work?</dt>
      <dd>Emerald bills are printed in fixed values. ATMs pay them out on cash withdrawals and cash advances. Anyone can redeem a bill on the web page for its full value. Bills are not printed at a desk.</dd>
      <dt>How do I register a corporation?</dt>
      <dd>Sign in and open Business from the menu. Pick a corporation name and a business sector from the list of 10 sectors, then add officers, company cards, invoices, payroll and business credit cards. The Analytics tab shows cash flow, spending, invoices, payroll and debt. The Business account type costs $10.99 a month from the Treasury Account. See <a href="/business-banking">Business banking</a>.</dd>
      <dt>How do I link a Pocket POS or vending machine?</dt>
      <dd>A Pocket POS and a vending machine both pay only into a corporation business account. In Settings, under "Pair a pocket POS or vending machine", pick the corporation where you are a director or treasurer and enter the code from the machine. They cannot be linked to a personal account.</dd>
      <dt>How does a vending machine work?</dt>
      <dd>A vending machine shows the items of its corporation on a touch screen, best on a 2 by 3 monitor. Tap an item, then pay with any Emerald card disk and PIN (or card number and PIN, or ExpressPay). The price goes to the corporation Treasury Account, the stock goes down by one, and the screen shows a pickup code. The corporation manages items, prices and stock under Business, Vending.</dd>
    </dl>

    <h2>Game computers</h2>
    <dl class="faq">
      <dt>How do I connect an ATM, POS, Card Desk, cheque desk or dashboard?</dt>
      <dd>Run the EUC installer on the computer. It gives a code. A member of staff approves a bank computer in the staff console. A Pocket POS is approved by a corporation officer in Settings, who picks the corporation. The computer then receives its own device key.</dd>
      <dt>A bank computer stopped working.</dt>
      <dd>Ask staff to look at the paired devices in the staff console. Staff can suspend a device, send it a software update, pair it again or revoke it. A revoked device must be paired again.</dd>
    </dl>
    <p><a href="/contact">Still stuck? See Contact.</a></p>
  </div>
  <aside class="sidebar">
    ${linkBox("Help topics", [["/helpdesk", "HelpDesk"], ["/rates", "Rates &amp; Fees"], ["/membership", "Account types"], ["/emerald-card", "Cards"], ["/borrowing", "Borrowing"], ["/business-banking", "Business"], ["/contact", "Contact"]])}
    ${SIDEBAR_OPEN}
  </aside>
</section>`,
  });

  files["contact.html"] = page({
    title: "Contact | Emerald Union of Credit",
    desc: "How to reach the Emerald Union of Credit: at the in-game Branch, through HelpDesk tickets, and the staff console for Union staff.",
    active: "",
    body: `${head("Contact", "How to reach the Union when you need a hand.", "Contact")}
<section class="wrap layout">
  <div class="prose">
    <h2>Members</h2>
    <p>The Union has no public phone line or outside office. Support happens inside the game world and through the bank's own systems.</p>
    <ul>
      <li><strong>HelpDesk ticket.</strong> Sign in, open HelpDesk and send a message. Staff answer in the staff console. Credit Card Plus members get priority.</li>
      <li><strong>At the Branch.</strong> Visit the Branch computer in the game and speak to a member of staff. This is the fastest way for frozen accounts, lost passwords, card disks and anything that needs approval.</li>
      <li><strong>Web pages first.</strong> Most questions are answered on the <a href="/helpdesk">HelpDesk</a> page and on the product pages.</li>
      <li><strong>Your account.</strong> Sign in to send a transfer, freeze a card, read statements and see your history.</li>
    </ul>

    <h2>What staff can do for you</h2>
    <ul>
      <li>Help with sign-in and a forgotten password.</li>
      <li>Freeze or close an account that is at risk.</li>
      <li>Approve account type requests and set your account type.</li>
      <li>Approve a bank computer, and revoke one that was lost.</li>
      <li>Write cheques and card disks at the cheque desk, and suspend, update, pair again or revoke bank computers.</li>
      <li>Answer HelpDesk tickets.</li>
      <li>Check the ledger and the audit record.</li>
    </ul>

    <h2>Union staff</h2>
    <p>Staff sign in at the <a href="/staff">staff console</a> with their handle, password and 6-digit code. Approvals, member search, account type requests, HelpDesk tickets, devices, cheques and the ledger check are all there.</p>
  </div>
  <aside class="sidebar">
    ${linkBox("Before you ask", [["/helpdesk", "HelpDesk"], ["/security", "Security"], ["/legal", "Legal"], ["/about", "About the Union"]])}
    <div class="box"><h2 class="box-head">Lost or stolen card?</h2><div class="box-body"><p>Sign in and freeze it on the <a href="/app#cards">Cards page</a> now. Then tell staff at the Branch.</p></div></div>
    ${SIDEBAR_HELP}
  </aside>
</section>`,
  });

  files["legal.html"] = page({
    title: "Legal and privacy | Emerald Union of Credit",
    desc: "The plain rules of the Emerald Union of Credit: accounts, payments, cheques, interest, privacy and changes to terms.",
    active: "",
    body: `${head("Legal and privacy", "The rules the Union runs by, in plain words.", "Legal")}
<section class="wrap layout">
  <div class="prose">
    <h2>Membership and accounts</h2>
    <ul>
      <li>An account belongs to one member, named by their handle. Keep your password and codes to yourself.</li>
      <li>Member accounts cannot go below zero. A frozen account can receive money but cannot send it.</li>
      <li>The Union may freeze or close an account to protect members or the bank, and staff will tell you why.</li>
    </ul>

    <h2>Payments</h2>
    <ul>
      <li>A transfer moves money from one account to another. Once a transfer is posted, it cannot be reversed without the receiver's agreement or a staff correction.</li>
      <li>Daily limits are set by account type and count from midnight to midnight UTC.</li>
      <li>The transfer fee, if any, is the one on the <a href="/rates">Rates &amp; Fees</a> page when you send the transfer.</li>
    </ul>

    <h2>Cheques and Emerald bills</h2>
    <ul>
      <li>Cheques are paper items written by members at an ATM or by staff at the cheque desk. A personal cheque may be deposited by anyone who holds it. A certified cheque may be deposited only by the payee named on it; its amount is set aside when it is written, and returned if the cheque is cancelled or expires. A cheque is valid for 180 days from the day it is written. A writer can cancel a cheque that has not been deposited.</li>
      <li>Emerald bills are payable to the holder. ATMs issue bills; lost bills cannot be replaced. A bill that has already been redeemed has no value. The bank charges no fee on Emerald bills.</li>
    </ul>

    <h2>Interest, credit and fees</h2>
    <ul>
      <li>Interest, account type limits and fees, credit limits, credit rates, card fees and cash advance fees are set by the Union and shown on the <a href="/rates">Rates &amp; Fees</a> page. They can change.</li>
      <li>Credit is a debt. Interest is charged on any statement balance left unpaid after the due date, and a late fee is added. A cash advance carries its fee and interest starts the day of the advance. Not paying does not cancel the debt.</li>
      <li>The credit score is set by the Union from your statement results. It is not a guarantee of any future limit.</li>
    </ul>

    <h2>Privacy</h2>
    <ul>
      <li>The Union keeps your handle, an optional email address, your accounts and their history, cards, credit, support tickets and notes. These are needed to run the bank.</li>
      <li>Staff can see member records to do their work, and every staff action is recorded in the audit log.</li>
      <li>Email is used only for copies of notifications you would get anyway. It is not sold or shared outside the Union.</li>
      <li>This website sets one cookie, your sign-in session. It uses no advertising or tracking cookies.</li>
    </ul>

    <h2>This is a game</h2>
    <p>The Emerald Union of Credit is part of a Minecraft game world. Balances, notes and credit are game money only and have no value in real life.</p>

    <h2>Changes</h2>
    <p>The Union may change these rules, rates and fees. The current version of this page and the <a href="/rates">Rates &amp; Fees</a> page is the one in force.</p>
  </div>
  <aside class="sidebar">
    ${linkBox("Related pages", [["/rates", "Rates &amp; Fees"], ["/security", "Security"], ["/helpdesk", "HelpDesk"], ["/contact", "Contact"]])}
    ${SIDEBAR_HELP}
  </aside>
</section>`,
  });

  files["signin.html"] = page({
    title: "Sign in | Emerald Union of Credit",
    desc: "Sign in to Emerald Union of Credit online banking.",
    active: "",
    scripts: ["public.js", "index.js"],
    body: `<section class="wrap" style="padding-bottom:40px;">
  <article class="card login-card">
    <h2>Sign in to online banking</h2>
    ${loginForm()}
    <p class="muted small" style="margin-top:10px;">New to the Union? <a href="/open">Open an account</a>. Staff use the <a href="/staff">staff console</a>.</p>
  </article>
</section>`,
  });

  files["open.html"] = page({
    title: "Open an account | Emerald Union of Credit",
    desc: "Open a membership at the Emerald Union of Credit. You get a Freedom Checking account at once, and can add Freedom Savings any time.",
    active: "",
    scripts: ["public.js", "index.js"],
    body: `${head("Open an account", "A membership takes a minute. You get a Freedom Checking account at once, and can add Freedom Savings any time.", "Open an account")}
<section class="wrap layout">
  <article class="card">
    <h2>Open a membership</h2>
    <form id="register-form" class="stack">
      <div class="field">
        <label for="reg-handle">Handle</label>
        <input id="reg-handle" name="handle" pattern="[A-Za-z0-9_]{3,24}" autocomplete="username" required>
        <span class="hint">3 to 24 letters, numbers or underscore.</span>
      </div>
      <div class="field">
        <label for="reg-email">Email (optional)</label>
        <input id="reg-email" name="email" type="email" autocomplete="email">
        <span class="hint">Used only for copies of account alerts.</span>
      </div>
      <div class="field">
        <label for="reg-name">Name (optional)</label>
        <input id="reg-name" name="name" maxlength="80" autocomplete="name">
        <span class="hint">Your name, as you want staff to see it.</span>
      </div>
      <div class="field">
        <label for="reg-discord">Discord username (optional)</label>
        <input id="reg-discord" name="discord" maxlength="33" autocomplete="off">
        <span class="hint">Your Discord username, so staff can reach you.</span>
      </div>
      <div class="field">
        <label for="reg-password">Password</label>
        <input id="reg-password" name="password" type="password" minlength="10" autocomplete="new-password" required>
        <span class="hint">At least 10 characters. You can add two-step sign-in after you join.</span>
      </div>
      <button class="btn gold" type="submit">Open membership</button>
      <p class="msg" id="register-msg" role="status"></p>
    </form>
    <p class="muted small" style="margin-top:10px;">Already a member? <a href="/signin">Sign in</a>.</p>
  </article>
  <aside class="sidebar">
    <div class="box"><h2 class="box-head">What you get at once</h2><div class="box-body"><ul><li>A Freedom Checking account.</li><li>Freedom Savings can be added any time.</li><li>Online banking at any hour.</li></ul></div></div>
    ${linkBox("Before you join", [["/personal", "Personal banking"], ["/rates", "Rates &amp; Fees"], ["/membership", "How account types work"], ["/security", "Security"]])}
    ${SIDEBAR_HELP}
  </aside>
</section>`,
  });

  return files;
}
