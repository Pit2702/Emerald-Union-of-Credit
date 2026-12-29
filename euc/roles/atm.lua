local httpc = require("lib.http")
local ui = require("lib.ui")
local carddisk = require("lib.disk")
local sync = require("lib.sync")
local M = {}

local function openAccounts(accounts)
  local list = {}
  for _, a in ipairs(accounts) do
    if a.status == "open" then
      table.insert(list, a)
    end
  end
  return list
end

local function profileOf(cfg, token)
  local me, err = httpc.request(cfg, "GET", "/v1/me", nil, { key = token })
  return me, err
end

local function readCard()
  if not peripheral.find("drive") then
    ui.bad("No disk drive found.")
    return nil
  end
  local card = carddisk.read()
  if not card then
    ui.bad("No card disk found. Put your card disk in the drive.")
    return nil
  end
  return card
end

local function offerReceipt(title, lines)
  if not ui.printerReady() then
    return
  end
  if ui.confirm("Print a receipt?", "Print receipt", "No receipt") then
    if ui.printPaper(title, lines) then
      ui.good("Receipt printed.")
    else
      ui.bad("Printer error. The receipt was not printed.")
    end
  end
end

local function signIn(cfg)
  while true do
    ui.title("ATM")
    ui.paint(colors.yellow, "Emerald Union of Credit")
    print("Put your green Emerald Card disk in the drive.")
    local card = readCard()
    if card then
      if card.kind ~= "debit" then
        ui.bad("This is not an Emerald Card debit disk.")
        print("Credit disks only offer a cash advance at the ATM.")
        ui.pause()
      else
        local pin = ui.secret("Card PIN", { digits = true, max = 4 }) or ""
        if pin ~= "" then
          local res, err = httpc.request(cfg, "POST", "/v1/cards/signin", { card_key = card.key, pin = pin }, { anon = true })
          if res then
            return { token = res.session, member = res.member, card = res.card, cardKey = card.key, pin = pin }
          end
          ui.bad(tostring(err and err.error or "Sign-in failed."))
          ui.pause()
        end
      end
    else
      ui.bad("Put the disk in the drive and try again.")
      ui.pause()
    end
    if not ui.confirm("Try again?", "Try again", "Back") then
      return nil
    end
  end
end

local function printNotes(res)
  for _, note in ipairs(res.notes or {}) do
    local lines = {
      "EMERALD UNION OF CREDIT",
      "EMERALD BILL",
      "Value: " .. note.denomination,
      "Serial: " .. note.serial,
      "Series: " .. note.series,
      "Redeem code: " .. note.code,
      "",
      "Deposit it with the serial and code at this ATM, or in online banking.",
    }
    if ui.printPaper("Emerald Bill " .. note.serial, lines) then
      print(note.denomination .. " / " .. note.serial .. " printed.")
    else
      ui.bad("Printer error. Note " .. note.serial .. " was not printed.")
    end
  end
end

local function cashAdvance(cfg)
  while true do
    ui.title("Cash advance")
    ui.paint(colors.yellow, "Credit card cash advance")
    print("Put your blue Credit Card Classic or gold Credit Card Plus disk in the drive.")
    local ready, why = ui.printerReady()
    if not ready then
      ui.bad((why or "The printer is missing.") .. " A cash advance needs a printer to pay out paper bills.")
      ui.pause()
      return
    end
    local card = readCard()
    if not card then
      ui.pause()
    elseif card.kind == "debit" then
      ui.bad("A debit disk cannot take a cash advance.")
      print("Take out cash with your debit card or use the Card Desk.")
      ui.pause()
    else
      local pin = ui.secret("Card PIN", { digits = true, max = 4 }) or ""
      if pin == "" then
        ui.pause()
      else
        local amountText = ui.ask("Cash amount ($)", { number = true, max = 12 })
        local amount = amountText and ui.dollars(amountText) or nil
        if not amount then
          ui.bad("Enter an amount like 20.00")
          ui.pause()
        else
          local res, err = httpc.request(cfg, "POST", "/v1/atm/cash-advance", { card_key = card.key, pin = pin, amount_cents = amount, idempotency_key = ui.key() }, { anon = true })
          if not res then
            ui.bad(tostring(err and err.error or "Cash advance failed."))
            ui.pause()
          else
            ui.title("Cash advance")
            ui.good("Cash advance " .. ui.money(res.amount_cents))
            print("Fee: " .. ui.money(res.fee_cents) .. " / Added to credit: " .. ui.money(res.total_cents))
            print("New credit balance: " .. res.credit.balance)
            print("Next statement date: " .. tostring(res.credit.next_statement_date or "-"))
            print("Printing bills...")
            printNotes(res)
            ui.pause()
          end
        end
      end
    end
    if not ui.confirm("Another cash advance?", "Another", "Back") then
      return
    end
  end
end

local function balances(cfg, token)
  local me, err = profileOf(cfg, token)
  if not me then
    return err
  end
  local credit = httpc.request(cfg, "GET", "/v1/credit", nil, { key = token })
  ui.title("Accounts")
  print("@" .. me.member.handle .. " / " .. (me.tier and me.tier.name or me.member.tier_id))
  print("Credit score: " .. tostring(me.member.credit_score))
  for _, a in ipairs(me.accounts) do
    print(a.name .. " / " .. a.id)
    print("  " .. a.balance .. (a.status ~= "open" and (" (" .. a.status .. ")") or ""))
  end
  if credit and credit.accounts and #credit.accounts > 0 then
    ui.paint(colors.yellow, "Credit")
    for _, c in ipairs(credit.accounts) do
      print(c.product_name .. " / balance " .. c.balance .. " / limit " .. c.credit_limit)
      print("  Available " .. c.available .. " / next statement " .. tostring(c.next_statement_date or "-"))
    end
  end
  local lines = { "EMERALD UNION OF CREDIT", "ATM BALANCE RECEIPT", "@" .. me.member.handle, "" }
  for _, a in ipairs(me.accounts) do
    table.insert(lines, a.name .. " " .. a.id .. ": " .. a.balance)
  end
  if credit and credit.accounts then
    for _, c in ipairs(credit.accounts) do
      table.insert(lines, c.product_name .. ": balance " .. c.balance .. " / limit " .. c.credit_limit .. " / next statement " .. tostring(c.next_statement_date or "-"))
    end
  end
  offerReceipt("ATM balance receipt", lines)
  ui.pause()
end

local function history(cfg, token)
  local me, err = profileOf(cfg, token)
  if not me then
    return err
  end
  local account = ui.accountPick(openAccounts(me.accounts))
  if not account then
    return nil
  end
  local offset = 0
  local pageSize = 4
  while true do
    local data, err2 = httpc.request(cfg, "GET", "/v1/accounts/" .. account.id .. "/history?limit=" .. pageSize .. "&offset=" .. offset, nil, { key = token })
    if not data then
      ui.bad(tostring(err2.error))
      ui.pause()
      return err2
    end
    ui.title("Recent activity")
    print(account.name, account.id)
    print("")
    if #data.entries == 0 then
      print("No more activity.")
    end
    for _, e in ipairs(data.entries) do
      local sign = e.amount_cents >= 0 and "+" or ""
      print(sign .. ui.money(e.amount_cents) .. " / " .. e.kind .. (e.memo ~= "" and (" / " .. e.memo) or ""))
      print("  " .. tostring(e.created_at):sub(1, 16):gsub("T", " ") .. " / after " .. ui.money(e.balance_after_cents))
    end
    local items = {}
    local actions = {}
    if #data.entries == pageSize then
      table.insert(items, "Older entries")
      table.insert(actions, "older")
    end
    if offset > 0 then
      table.insert(items, "Newer entries")
      table.insert(actions, "newer")
    end
    table.insert(items, { label = "Back", style = "ghost" })
    local choice = ui.menu(items)
    local action = choice and actions[choice]
    if action == "older" then
      offset = offset + pageSize
    elseif action == "newer" then
      offset = math.max(0, offset - pageSize)
    else
      return nil
    end
  end
end

local function withdraw(cfg, token, session)
  local ready, why = ui.printerReady()
  if not ready then
    ui.bad((why or "The printer is missing.") .. " Cash withdrawal needs a printer to pay out paper bills.")
    ui.pause()
    return nil
  end
  ui.title("Withdraw cash")
  print("Cash comes from your checking account as paper bills.")
  local amount = ui.dollars(ui.ask("Cash amount ($)", { number = true, max = 12 }) or "")
  if not amount then
    ui.bad("Enter an amount like 20.00")
    ui.pause()
    return nil
  end
  local res, err = httpc.request(cfg, "POST", "/v1/atm/withdraw", { card_key = session.cardKey or "", pin = session.pin, amount_cents = amount, idempotency_key = ui.key() }, { anon = true })
  if not res then
    ui.bad(tostring(err and err.error or "Withdrawal failed."))
    ui.pause()
    return nil
  end
  ui.title("Withdraw cash")
  ui.good("Withdrew " .. ui.money(res.amount_cents))
  print("New balance: " .. tostring(res.account and res.account.balance or "-"))
  print("Printing bills...")
  printNotes(res)
  local lines = { "EMERALD UNION OF CREDIT", "ATM WITHDRAWAL", "@" .. session.member.handle, "", "Amount: " .. ui.money(res.amount_cents), "From: " .. tostring(res.account and res.account.id or ""), "Balance after: " .. tostring(res.account and res.account.balance or ""), "Reference: " .. tostring(res.tx_id or "") }
  offerReceipt("ATM withdrawal receipt", lines)
  ui.pause()
end

local function send(cfg, token)
  local me, err = profileOf(cfg, token)
  if not me then
    return err
  end
  ui.title("Send money")
  local from = ui.accountPick(openAccounts(me.accounts))
  if not from then
    return nil
  end
  local to = (ui.ask("To (handle or ACC-123456)", { max = 32 }) or ""):gsub("^@", "")
  if to == "" then
    return nil
  end
  local amount = ui.dollars(ui.ask("Amount ($)", { number = true, max = 12 }) or "")
  if not amount then
    ui.bad("Enter an amount like 25.00")
    ui.pause()
    return nil
  end
  local memo = ui.ask("Memo (optional)", { optional = true, max = 60 }) or ""
  local body = { from_account = from.id, amount_cents = amount, memo = memo, idempotency_key = ui.key(), channel = "atm" }
  if to:match("^ACC%-%d%d%d%d%d%d$") then
    body.to_account = to:upper()
  else
    body.to_handle = to:lower()
    print("Send to another member costs $1.00. The fee comes from " .. from.id .. ".")
    if not ui.confirm("Continue?", "Send money", "Cancel") then
      return nil
    end
  end
  local res, err2 = httpc.request(cfg, "POST", "/v1/transfers", body, { key = token })
  if not res then
    ui.bad(tostring(err2.error))
    ui.pause()
    return err2
  end
  ui.title("Money sent")
  ui.good("Sent " .. ui.money(res.amount_cents) .. " to " .. to .. ".")
  if res.fee_cents and res.fee_cents > 0 then
    print("Fee: " .. ui.money(res.fee_cents))
  end
  print("From balance: " .. res.from.balance)
  print("Reference: " .. res.tx_id)
  local lines = { "EMERALD UNION OF CREDIT", "ATM TRANSFER RECEIPT", "@" .. me.member.handle, "", "From: " .. from.id, "To: " .. to, "Amount: " .. ui.money(res.amount_cents), "Fee: " .. ui.money(res.fee_cents or 0) }
  if memo ~= "" then
    table.insert(lines, "Memo: " .. memo)
  end
  table.insert(lines, "Balance after: " .. res.from.balance)
  table.insert(lines, "Reference: " .. res.tx_id)
  offerReceipt("ATM transfer receipt", lines)
  ui.pause()
end

local function depositCheque(cfg, token)
  local me, err = profileOf(cfg, token)
  if not me then
    return err
  end
  ui.title("Deposit a cheque")
  local id = (ui.ask("Cheque number (CQ-...)", { max = 24 }) or ""):upper():gsub("%s", "")
  if id == "" then
    return nil
  end
  local account = ui.accountPick(openAccounts(me.accounts))
  if not account then
    return nil
  end
  local res, err2 = httpc.request(cfg, "POST", "/v1/cheques/" .. id .. "/deposit", { account_id = account.id }, { key = token })
  if not res then
    ui.bad(tostring(err2.error))
    ui.pause()
    return err2
  end
  ui.title("Cheque deposited")
  ui.good("Deposited " .. ui.money(res.amount_cents) .. ".")
  print("New balance: " .. res.account.balance)
  ui.pause()
end

local function openChecking(accounts)
  local list = {}
  for _, a in ipairs(accounts) do
    if a.status == "open" and a.kind == "checking" then
      table.insert(list, a)
    end
  end
  return list
end

local function writeCheque(cfg, token)
  local ready, why = ui.printerReady()
  if not ready then
    ui.bad((why or "The printer is missing.") .. " A cheque needs the ATM printer.")
    ui.pause()
    return nil
  end
  local me, err = profileOf(cfg, token)
  if not me then
    return err
  end
  ui.title("Write a cheque")
  print("A personal cheque can be deposited by anyone. A certified cheque can only be deposited by the member it is paid to.")
  local kindPick = ui.menu({ "Personal cheque (anyone can deposit)", "Certified cheque (payee only)", { label = "Back", style = "ghost" } })
  if kindPick ~= 1 and kindPick ~= 2 then
    return nil
  end
  local kind = kindPick == 1 and "personal" or "certified"
  local accounts = openChecking(me.accounts)
  if #accounts == 0 then
    ui.bad("You have no open checking account.")
    ui.pause()
    return nil
  end
  local account = ui.accountPick(accounts)
  if not account then
    return nil
  end
  local body = { kind = kind, account_id = account.id, channel = "game" }
  if kind == "certified" then
    local payee = (ui.ask("Pay to (handle)", { max = 32 }) or ""):gsub("^@", ""):lower()
    if payee == "" then
      ui.bad("Enter the payee handle.")
      ui.pause()
      return nil
    end
    body.payee_handle = payee
  end
  local amount = ui.dollars(ui.ask("Cheque amount ($)", { number = true, max = 12 }) or "")
  if not amount then
    ui.bad("Enter an amount like 40.00")
    ui.pause()
    return nil
  end
  body.amount_cents = amount
  body.memo = ui.ask("Memo (optional)", { optional = true, max = 60 }) or ""
  ui.title("Write a cheque")
  print((kind == "personal" and "Personal cheque" or "Certified cheque") .. " for " .. ui.money(amount))
  if kind == "certified" then
    print("Pay to: @" .. body.payee_handle)
    print("The money is held by the Union at once.")
  else
    print("Anyone who holds the paper can deposit it.")
  end
  print("From: " .. account.name .. " " .. account.id)
  if not ui.confirm("Write and print this cheque?", "Write cheque", "Cancel") then
    return nil
  end
  local res, err2 = httpc.request(cfg, "POST", "/v1/cheques", body, { key = token })
  if not res then
    ui.bad(tostring(err2 and err2.error or "Cheque failed."))
    ui.pause()
    return err2
  end
  local c = res.cheque
  local personal = kind == "personal"
  local lines = {
    "EMERALD UNION OF CREDIT",
    personal and "PERSONAL CHEQUE" or "CERTIFIED CHEQUE",
    "No: " .. tostring(c.id),
    personal and "Pay to: bearer (anyone can deposit)" or ("Pay to: @" .. tostring(c.payee_handle)),
    "Amount: " .. tostring(c.amount),
    "Drawer: @" .. tostring(c.issuer_handle),
    "Account: " .. tostring(c.issuer_account_id),
    "Series: " .. tostring(c.series),
  }
  if c.memo and c.memo ~= "" then
    table.insert(lines, "Memo: " .. c.memo)
  end
  table.insert(lines, "")
  table.insert(lines, personal and "Deposit with the cheque number in online banking or at an ATM." or ("Only @" .. tostring(c.payee_handle) .. " can deposit this cheque."))
  table.insert(lines, "It expires 180 days after it was written.")
  ui.title("Cheque written")
  ui.good("Cheque " .. tostring(c.id) .. " for " .. tostring(c.amount) .. ".")
  if ui.printPaper((personal and "EUC Personal Cheque " or "EUC Certified Cheque ") .. tostring(c.id), lines) then
    print("The cheque was printed. Give it to the payee.")
  else
    ui.bad("The cheque was recorded, but the printer did not print it.")
    print("Write down the cheque number " .. tostring(c.id) .. ".")
  end
  ui.pause()
end

local function redeemNote(cfg, token)
  local me, err = profileOf(cfg, token)
  if not me then
    return err
  end
  ui.title("Deposit a bill")
  local serial = (ui.ask("Bill serial (EN-...)", { max = 24 }) or ""):upper():gsub("%s", "")
  if serial == "" then
    return nil
  end
  local code = (ui.ask("Redeem code", { max = 24 }) or ""):upper():gsub("%s", "")
  if code == "" then
    return nil
  end
  local account = ui.accountPick(openAccounts(me.accounts))
  if not account then
    return nil
  end
  local res, err2 = httpc.request(cfg, "POST", "/v1/notes/redeem", { serial = serial, code = code, account_id = account.id, channel = "game" }, { key = token })
  if not res then
    ui.bad(tostring(err2.error))
    ui.pause()
    return err2
  end
  ui.title("Bill deposited")
  ui.good("Deposited " .. ui.money(res.amount_cents) .. " from " .. res.serial .. ".")
  print("New balance: " .. res.account.balance)
  ui.pause()
end

local function changePin(cfg, token, session)
  ui.title("Change card PIN")
  print("The first PIN change is free. Later changes cost $1.00 from your account.")
  local newPin = ui.secret("New PIN (4 digits)", { digits = true, max = 4 }) or ""
  if not newPin:match("^%d%d%d%d$") then
    ui.bad("The PIN must be 4 digits.")
    ui.pause()
    return nil
  end
  local again = ui.secret("New PIN again", { digits = true, max = 4 }) or ""
  if again ~= newPin then
    ui.bad("The two PINs do not match.")
    ui.pause()
    return nil
  end
  if not ui.confirm("Change the PIN now?", "Change PIN", "Cancel") then
    return nil
  end
  local res, err = httpc.request(cfg, "POST", "/v1/atm/pin", { card_key = session.cardKey or "", pin = session.pin, new_pin = newPin }, { anon = true })
  if not res then
    ui.bad(tostring(err and err.error or "PIN change failed."))
    ui.pause()
    return nil
  end
  session.pin = newPin
  ui.title("PIN changed")
  ui.good("Card PIN changed.")
  if res.fee_cents and res.fee_cents > 0 then
    print("Fee: " .. ui.money(res.fee_cents) .. " came from your account.")
  else
    print("No fee for this change.")
  end
  ui.pause()
end

local function printPendingLoanCheques(cfg, token)
  local res = httpc.request(cfg, "GET", "/v1/loans/cheque-pending", nil, { key = token })
  local list = (res and res.pending_cheques) or {}
  if #list == 0 then
    return
  end
  local ready, why = ui.printerReady()
  if not ready then
    ui.title("Loan cheque waiting")
    ui.bad(why or "The printer is missing.")
    print("A loan cheque is waiting. Use an ATM with a printer to print it.")
    ui.pause()
    return
  end
  for _, item in ipairs(list) do
    ui.title("Loan cheque")
    print("Loan " .. tostring(item.id) .. " for " .. tostring(item.amount) .. " is approved.")
    print("APR " .. string.format("%.2f", (tonumber(item.apr_bps) or 0) / 100) .. "% over " .. tostring(item.term_months) .. " months.")
    if ui.confirm("Print the certified loan cheque now?", "Print cheque", "Not now") then
      local out, err = httpc.request(cfg, "POST", "/v1/loans/" .. item.id .. "/print-cheque", {}, { key = token })
      if out and out.cheque then
        local c = out.cheque
        local lines = {
          "EMERALD UNION OF CREDIT",
          "CERTIFIED LOAN CHEQUE",
          "Cheque: " .. tostring(c.id),
          "Pay to: " .. (c.payee_name or ("@" .. tostring(c.payee_handle))),
          "Amount: " .. tostring(c.amount),
          "Memo: " .. tostring(c.memo),
          "Drawer: Emerald Union of Credit",
          "Account: " .. tostring(c.issuer_account_id),
          "Series: " .. tostring(c.series),
          "",
          tostring(c.deposit_note or "Deposit this cheque to your checking account in online banking or at an ATM."),
          "It expires 180 days after it was written.",
        }
        ui.title("Loan cheque printed")
        ui.good("Cheque " .. tostring(c.id) .. " for " .. tostring(c.amount) .. " printed.")
        if ui.printPaper("EUC Loan Cheque " .. tostring(c.id), lines) then
          print("Interest on loan " .. tostring(item.id) .. " starts today.")
        else
          ui.bad("The cheque was recorded, but the printer did not print it.")
          print("Write down cheque number " .. tostring(c.id) .. " and ask staff for help.")
        end
      else
        ui.bad(tostring(err and err.error or "Could not record the loan cheque."))
      end
      ui.pause()
    end
  end
end

local function publicBoard(cfg)
  local board = httpc.request(cfg, "GET", "/v1/public/board", nil, { anon = true })
  return board
end

function M.run(cfg)
  local state = { cursor = 0 }
  while true do
    local sres = sync.sync(cfg, state)
    if sres then
      if sres.suspended then
        sync.waitUnsuspended(cfg, state, "ATM")
      elseif sync.show(sres) then
        ui.pause()
      end
    end
    ui.title("ATM")
    ui.paint(colors.yellow, "Emerald Union of Credit")
    local board = publicBoard(cfg)
    if board and board.notice_of_day and board.notice_of_day ~= "" then
      ui.paint(colors.yellow, "Notice of the day")
      print(board.notice_of_day)
    end
    local start = ui.menu({ "Sign in with debit card disk", "Credit card cash advance" })
    if start == 2 then
      cashAdvance(cfg)
    else
      local session = signIn(cfg)
      if session then
        printPendingLoanCheques(cfg, session.token)
        local token = session.token
        local handlers = { balances, withdraw, history, send, depositCheque, writeCheque, redeemNote, changePin }
        while token do
          ui.title("ATM")
          print("Hello, " .. tostring(session.member.mc_name or ("@" .. session.member.handle)) .. " (@" .. session.member.handle .. ")")
          print("Signed in. Pick an action.")
          local choice = ui.menu({ "Balances", "Withdraw cash", "Recent activity", "Send money", "Deposit a cheque", "Write a cheque", "Deposit a bill (serial and code)", "Change card PIN", "Sign out" })
          if choice == 9 then
            httpc.logout(cfg, token)
            token = nil
          elseif choice and handlers[choice] then
            local err = handlers[choice](cfg, token, session)
            if err and err.code == "unauthorized" then
              ui.bad("Session ended. Sign in again.")
              ui.pause()
              token = nil
            end
          end
        end
      end
    end
  end
end

return M
