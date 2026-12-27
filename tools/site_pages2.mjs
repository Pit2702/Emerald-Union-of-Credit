export function morePages({ page, head, box, linkBox, loginForm, SIDEBAR_HELP, SIDEBAR_OPEN }) {
  const files = {};

  files["borrowing.html"] = page({
    title: "Borrowing and the Credit Line | Emerald Union of Credit",
    desc: "How the Credit Line works at the Emerald Union of Credit: limits by tier, monthly statements, minimum payments, interest after the due date and the credit score.",
    active: "borrowing",
    body: `${head("Borrowing", "The Credit Line lets you spend up to a limit set by your tier, then pay it back on a monthly schedule. On-time payments build your credit score.", "Borrowing")}
<section class="wrap layout">
  <div class="prose">
    <h2>The Credit Line</h2>
    <p>A Credit Line is a credit account in your name. Open it from the cards page. Its limit and yearly rate (APR) start from your tier.</p>
    <ul>
      <li><strong>Spend.</strong> A credit card issued on the account spends up to the limit. Payments at a Pocket POS count toward the limit.</li>
      <li><strong>Statements.</strong> Once a month, on your statement day, the Union makes a statement. It shows the balance, a minimum payment and a due date 21 days later.</li>
      <li><strong>Minimum payment.</strong> The larger of $10.00 or 5% of the statement balance. You can pay more, or the whole balance, at any time.</li>
      <li><strong>Interest.</strong> If the balance is not paid in full by the due date, interest is charged on the unpaid part at one twelfth of the APR.</li>
      <li><strong>Payments.</strong> Pay from your checking or savings account on the cards page. A payment shows on your account history and on the Credit Line at once.</li>
    </ul>

    <h2>Limits and rates by tier</h2>
    <div class="table-wrap">
      <table data-tier-table="credit">
        <thead><tr><th>Tier</th><th class="num">Credit limit</th><th class="num">Credit APR</th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
    <p class="fineprint" data-rates-note>Figures come from the live schedule in the Core.</p>

    <h2>Your credit score</h2>
    <p>Every member has a credit score from 300 to 850. A new member starts at 600. The score is checked at each statement and moves with the result:</p>
    <ul>
      <li>Paying the statement in full by the due date raises the score.</li>
      <li>Paying the minimum, or paying late, lowers it.</li>
      <li>The score is shown with your Credit Line on the cards page.</li>
    </ul>

    <h2>Borrow with care</h2>
    <p>A Credit Line is a loan, not extra income. Interest is charged on what you do not pay back by the due date. Borrow only what you can repay from your next income, and pay the full statement whenever you can.</p>

    <h2>Ready to open one?</h2>
    <p><a class="btn" href="/cards">Go to cards and credit</a> <a class="btn ghost" href="/signin">Sign in first</a></p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_OPEN}
    ${linkBox("Credit", [["/emerald-card", "Emerald Card"], ["/cards", "Cards page"], ["/rates", "Rates & Fees"], ["/help", "Help with credit"]])}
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
      <li>Members can add a two-step code (TOTP) from an authenticator app. After that, sign-in asks for your password and a fresh 6-digit code.</li>
      <li>Staff sign-in always needs the 6-digit code as well as the password.</li>
      <li>The Union never asks for a code or a password by message.</li>
    </ul>

    <h2>Cards and accounts</h2>
    <ul>
      <li>Freeze or cancel an Emerald Card at any time from the cards page. A frozen card cannot spend; the account behind it is not touched.</li>
      <li>A staff member can freeze or close an account. A frozen account can still receive money but cannot send it.</li>
      <li>Member accounts cannot go below zero.</li>
    </ul>

    <h2>Game computers</h2>
    <ul>
      <li>ATMs, POS units, Mint desks and dashboards never hold your password. Each one is paired with the Core and gets its own device key.</li>
      <li>A bank computer is approved in the staff console with a one-time code; a Pocket POS is approved by a signed-in member.</li>
      <li>Staff can see every paired device and revoke one at once if it is lost or misused.</li>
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
      <li>Freeze a card at once if you think someone else has it.</li>
    </ul>
  </div>
  <aside class="sidebar">
    ${linkBox("Help and policies", [["/help", "Help"], ["/contact", "Contact"], ["/legal", "Legal"], ["/about", "About the Union"]])}
    <div class="box"><h2 class="box-head">Lost card?</h2><div class="box-body"><p>Sign in and freeze the card on the cards page. Then speak to a member of staff at the Branch or through the staff console.</p></div></div>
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
          <tr><td>Branch computer</td><td>Minecraft, CC:Tweaked</td><td>Links the ATMs, POS units, Mint desks and kiosks to the Core.</td></tr>
          <tr><td>ATMs</td><td>Minecraft, CC:Tweaked</td><td>Cash deposits and withdrawals with printed Emerald Notes.</td></tr>
          <tr><td>Pocket POS</td><td>Minecraft, CC:Tweaked</td><td>Card payments in shops.</td></tr>
          <tr><td>Mint desk</td><td>Minecraft, CC:Tweaked</td><td>Prints and redeems Emerald Notes.</td></tr>
          <tr><td>Public dashboard</td><td>In game or a monitor</td><td>Shows members, deposits, notes and credit outstanding, and the tier table.</td></tr>
        </tbody>
      </table>
    </div>

    <h2>Members</h2>
    <p>Members open accounts for themselves, hold Emerald Cards and Credit Lines, write cheques, keep printed Emerald Notes, and can register a corporation for business banking. Tiers reward members who keep more with the Union. See <a href="/membership">Membership</a> and <a href="/rates">Rates &amp; Fees</a>.</p>

    <h2>Staff</h2>
    <p>Staff work in the staff console and at the Branch. They approve bank computers, set tiers, freeze or close accounts, issue and redeem notes and cheques, and check the ledger. See the <a href="/staff">staff console</a>.</p>
  </div>
  <aside class="sidebar">
    ${SIDEBAR_OPEN}
    ${linkBox("About the Union", [["/rates", "Rates &amp; Fees"], ["/membership", "Membership tiers"], ["/security", "Security"], ["/legal", "Legal"], ["/contact", "Contact"]])}
    ${SIDEBAR_HELP}
  </aside>
</section>`,
  });

  files["help.html"] = page({
    title: "Help | Emerald Union of Credit",
    desc: "Answers to common questions about Emerald Union of Credit accounts, tiers, transfers, cards, credit, cheques, Emerald Notes, business banking and game computers.",
    active: "",
    body: `${head("Help", "Answers to the questions members ask most. If your question is not here, see Contact.", "Help")}
<section class="wrap layout">
  <div class="prose">
    <h2>Your account</h2>
    <dl class="faq">
      <dt>How do I open an account?</dt>
      <dd>Go to <a href="/open">Open an account</a>, choose a handle and a password of at least 10 characters, and submit the form. An email address is optional. Your Everyday Checking and Emerald Savings accounts open at once.</dd>
      <dt>I forgot my password. Can I reset it?</dt>
      <dd>There is no self-service reset yet. Speak to a member of staff. They can help you from the staff console.</dd>
      <dt>How do I add a two-step code?</dt>
      <dd>Sign in, open the accounts page and follow the security steps. You need an authenticator app on your phone or computer. Keep the setup key somewhere safe.</dd>
      <dt>Why does my balance not match what I expected?</dt>
      <dd>Open your account history on the accounts page. Every posting is listed with its date, amount and the balance after it. Interest is posted once a day.</dd>
    </dl>

    <h2>Tiers and interest</h2>
    <dl class="faq">
      <dt>How do I move to a higher tier?</dt>
      <dd>Keep more in your checking and savings. After each day's interest, the Union totals both accounts. When the total reaches the next tier's "Auto tier at" amount, that tier starts by itself. A member of staff can also set your tier.</dd>
      <dt>How is interest paid?</dt>
      <dd>Once a day, on each open account with a balance. Checking pays the checking base rate. Savings pays the savings base rate plus your tier bonus. See <a href="/rates">Rates &amp; Fees</a> for today's figures.</dd>
      <dt>What is the monthly tier fee on the schedule?</dt>
      <dd>The schedule lists a monthly fee for each tier. The figures in force are always the ones on the <a href="/rates">Rates &amp; Fees</a> page.</dd>
    </dl>

    <h2>Transfers and payments</h2>
    <dl class="faq">
      <dt>Why did my transfer fail with a daily limit message?</dt>
      <dd>Transfers from your own accounts are limited per tier for each UTC day. The message shows your tier's limit. A higher tier gives a higher limit. Transfers from a corporation's Treasury do not count toward a member's limit.</dd>
      <dt>Can I send money to someone by handle?</dt>
      <dd>Yes. Enter their handle as the payee on the accounts page. The handle must belong to an active member.</dd>
      <dt>What is a standing payment?</dt>
      <dd>A fixed transfer that repeats on a timer. Set it up on the payments page and cancel it there whenever you like. If a payment cannot be made, it is marked as failed and does not use up its remaining count.</dd>
      <dt>Can I download my statement?</dt>
      <dd>Yes. Statements are made monthly for each account. Open the statements section on the payments page and download the CSV file.</dd>
    </dl>

    <h2>Cards and credit</h2>
    <dl class="faq">
      <dt>How do I get an Emerald Card?</dt>
      <dd>Sign in, open the cards page, choose the account to spend from and set a PIN. You can freeze, cancel or change the PIN at any time.</dd>
      <dt>Why was my card payment refused?</dt>
      <dd>Check that the card is not frozen or cancelled, that the account has enough money, and that the payment is within your tier's daily card limit. A Pocket POS also needs the right card number and PIN.</dd>
      <dt>How do I pay my Credit Line?</dt>
      <dd>On the cards page, choose the amount and the account to pay from. Paying the full statement by the due date avoids interest. The minimum payment is the larger of $10.00 or 5% of the statement balance.</dd>
      <dt>What does my credit score do?</dt>
      <dd>The score runs from 300 to 850 and starts at 600. Paying statements in full and on time raises it; paying late lowers it. It is shown with your Credit Line.</dd>
    </dl>

    <h2>Cheques, notes and business</h2>
    <dl class="faq">
      <dt>How does a cheque work?</dt>
      <dd>Write a cheque on the payments page to a member's handle. The money stays in your account until they deposit it. A cheque expires 180 days after it is written. You can cancel one that has not been deposited.</dd>
      <dt>How do Emerald Notes work?</dt>
      <dd>Notes are printed in fixed values. You get them from a Mint desk or a withdrawal, they are yours to keep, and anyone can redeem them at the web page, an ATM or a Mint desk for their full value.</dd>
      <dt>How do I register a corporation?</dt>
      <dd>Sign in and open Business from the menu. Register the corporation, then add officers, company cards, invoices and payroll. See <a href="/business-banking">Business banking</a>.</dd>
    </dl>

    <h2>Game computers</h2>
    <dl class="faq">
      <dt>How do I connect an ATM, POS, Mint desk or dashboard?</dt>
      <dd>Run the EUC installer on the computer. It gives a code. A member of staff approves a bank computer in the staff console; a Pocket POS is approved by a signed-in member. The computer then receives its own device key.</dd>
      <dt>A bank computer stopped working.</dt>
      <dd>Ask staff to look at the paired devices in the staff console. If the device was lost or misused, staff can revoke it, and it must be paired again.</dd>
    </dl>
    <p><a href="/contact">Still stuck? See Contact.</a></p>
  </div>
  <aside class="sidebar">
    ${linkBox("Help topics", [["/help", "Your account"], ["/rates", "Rates &amp; Fees"], ["/membership", "Tiers"], ["/emerald-card", "Emerald Card"], ["/borrowing", "Borrowing"], ["/business-banking", "Business"], ["/contact", "Contact"]])}
    ${SIDEBAR_OPEN}
  </aside>
</section>`,
  });

  files["contact.html"] = page({
    title: "Contact | Emerald Union of Credit",
    desc: "How to reach the Emerald Union of Credit: at the in-game Branch, through member systems, and the staff console for Union staff.",
    active: "",
    body: `${head("Contact", "How to reach the Union when you need a hand.", "Contact")}
<section class="wrap layout">
  <div class="prose">
    <h2>Members</h2>
    <p>The Union has no public phone line or outside office. Support happens inside the game world and through the bank's own systems.</p>
    <ul>
      <li><strong>At the Branch.</strong> Visit the Branch computer in the game and speak to a member of staff. This is the fastest way for frozen accounts, lost passwords, card problems and anything that needs approval.</li>
      <li><strong>Web pages first.</strong> Most questions are answered on the <a href="/help">Help</a> page and on the product pages.</li>
      <li><strong>Your account.</strong> Sign in to send a transfer, freeze a card, read statements and see your history.</li>
    </ul>

    <h2>What staff can do for you</h2>
    <ul>
      <li>Help with sign-in and a forgotten password.</li>
      <li>Freeze or close an account that is at risk.</li>
      <li>Set your tier, or restore the automatic tier.</li>
      <li>Approve a bank computer, and revoke one that was lost.</li>
      <li>Issue and redeem cheques and Emerald Notes.</li>
      <li>Check the ledger and the audit record.</li>
    </ul>

    <h2>Union staff</h2>
    <p>Staff sign in at the <a href="/staff">staff console</a> with their handle, password and 6-digit code. Approvals, member search, devices, notes, cheques and the ledger check are all there.</p>
  </div>
  <aside class="sidebar">
    ${linkBox("Before you ask", [["/help", "Help"], ["/security", "Security"], ["/legal", "Legal"], ["/about", "About the Union"]])}
    <div class="box"><h2 class="box-head">Lost or stolen card?</h2><div class="box-body"><p>Sign in and freeze it on the <a href="/cards">cards page</a> now. Then tell staff at the Branch.</p></div></div>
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
      <li>Daily limits are set by tier and count from midnight to midnight UTC.</li>
      <li>The transfer fee, if any, is the one on the <a href="/rates">Rates &amp; Fees</a> page when you send the transfer.</li>
    </ul>

    <h2>Cheques and Emerald Notes</h2>
    <ul>
      <li>A cheque is valid for 180 days from the day it is written. The money stays in the writer's account until the payee deposits it. A writer can cancel a cheque that has not been deposited.</li>
      <li>Emerald Notes are payable to the holder. Lost notes cannot be replaced. A note that has already been redeemed has no value.</li>
    </ul>

    <h2>Interest, credit and fees</h2>
    <ul>
      <li>Interest, tier limits, credit limits, credit rates and fees are set by the Union and shown on the <a href="/rates">Rates &amp; Fees</a> page. They can change.</li>
      <li>A Credit Line is a debt. Interest is charged on any statement balance left unpaid after the due date. Not paying does not cancel the debt.</li>
      <li>The credit score is set by the Union from your statement results. It is not a guarantee of any future limit.</li>
    </ul>

    <h2>Privacy</h2>
    <ul>
      <li>The Union keeps your handle, an optional email address, your accounts and their history, cards, credit and notes. These are needed to run the bank.</li>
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
    ${linkBox("Related pages", [["/rates", "Rates &amp; Fees"], ["/security", "Security"], ["/help", "Help"], ["/contact", "Contact"]])}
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
    desc: "Open a membership at the Emerald Union of Credit. You get an Everyday Checking account and an Emerald Savings account at once.",
    active: "",
    scripts: ["public.js", "index.js"],
    body: `${head("Open an account", "A membership takes a minute. You get an Everyday Checking account and an Emerald Savings account at once.", "Open an account")}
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
    <div class="box"><h2 class="box-head">What you get at once</h2><div class="box-body"><ul><li>Everyday Checking and Emerald Savings.</li><li>The Member tier, with no monthly fee.</li><li>Online banking at any hour.</li></ul></div></div>
    ${linkBox("Before you join", [["/personal", "Personal banking"], ["/rates", "Rates &amp; Fees"], ["/membership", "How tiers work"], ["/security", "Security"]])}
    ${SIDEBAR_HELP}
  </aside>
</section>`,
  });

  return files;
}
