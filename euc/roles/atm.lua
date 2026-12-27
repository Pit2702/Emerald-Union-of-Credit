local httpc = require("lib.http")
local ui = require("lib.ui")
local carddisk = require("lib.disk")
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

local function signIn(cfg)
  while true do
    ui.title("ATM")
    ui.paint(colors.yellow, "Emerald Union of Credit")
    print("")
    print("Put your green Emerald Card disk in the drive.")
    print("")
    local card = readCard()
    if card then
      if card.kind ~= "debit" then
        ui.bad("This is not an Emerald Card debit disk.")
        print("Credit disks only offer a cash advance at the ATM.")
        ui.pause()
      else
        local pin = ui.secret("Card PIN") or ""
        local res, err = httpc.request(cfg, "POST", "/v1/cards/signin", { card_key = card.key, pin = pin }, { anon = true })
        if res then
          return res.session
        end
        ui.bad(tostring(err and err.error or "Sign-in failed."))
        ui.pause()
      end
    else
      ui.pause()
    end
    local again = ui.menu({ "Try again", "Stop" })
    if again ~= 1 then
      return nil
    end
  end
end

local function cashAdvance(cfg)
  while true do
    ui.title("Cash advance")
    ui.paint(colors.yellow, "Credit card cash advance")
    print("Put your blue Credit Card or gold Credit Plus disk in the drive.")
    print("")
    local ready, why = ui.printerReady()
    if not ready then
      ui.bad((why or "The printer is missing.") .. " A cash advance needs a printer to pay out Emerald Notes.")
      ui.pause()
      return nil
    end
    local card = readCard()
    if not card then
      ui.pause()
    elseif card.kind == "debit" then
      ui.bad("A debit disk cannot take a cash advance.")
      print("Take out cash with your debit card or use the Card Desk.")
      ui.pause()
    else
      local pin = ui.secret("Card PIN") or ""
      local amount = ui.dollars(ui.ask("Cash amount ($)"))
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
          print("")
          print("Printing Emerald Notes...")
          for _, note in ipairs(res.notes) do
            local lines = {
              "EMERALD UNION OF CREDIT",
              "EMERALD NOTE",
              "Value: " .. note.denomination,
              "Serial: " .. note.serial,
              "Series: " .. note.series,
              "Redeem code: " .. note.code,
              "",
              "Redeem with the serial and code in a member account or at a Mint desk.",
            }
            if ui.printPaper("Emerald Note " .. note.serial, lines) then
              print(note.denomination .. " / " .. note.serial .. " printed.")
            else
              ui.bad("Printer error. Note " .. note.serial .. " was not printed.")
            end
          end
          ui.pause()
        end
      end
    end
    local again = ui.menu({ "Another cash advance", "Back" })
    if again ~= 1 then
      return nil
    end
  end
end

local function balances(cfg, token)
  local me, err = profileOf(cfg, token)
  if not me then
    return err
  end
  ui.title("Accounts")
  print("@" .. me.member.handle .. " / " .. (me.tier and me.tier.name or me.member.tier_id))
  print("Credit score: " .. tostring(me.member.credit_score))
  print("")
  for _, a in ipairs(me.accounts) do
    print(a.name .. " / " .. a.id)
    print("  " .. a.balance .. (a.status ~= "open" and (" (" .. a.status .. ")") or ""))
  end
  ui.pause()
end

local function history(cfg, token)
  local me, err = profileOf(cfg, token)
  if not me then
    return err
  end
  ui.title("Recent activity")
  local account = ui.accountPick(me.accounts)
  if not account then
    return nil
  end
  local data, err2 = httpc.request(cfg, "GET", "/v1/accounts/" .. account.id .. "/history?limit=10", nil, { key = token })
  if not data then
    ui.bad(tostring(err2.error))
    ui.pause()
    return err2
  end
  ui.title("Recent activity")
  print(account.name, account.id)
  print("")
  if #data.entries == 0 then
    print("No activity yet.")
  end
  for _, e in ipairs(data.entries) do
    local sign = e.amount_cents >= 0 and "+" or ""
    print(sign .. ui.money(e.amount_cents) .. " / " .. e.kind .. (e.memo ~= "" and (" / " .. e.memo) or ""))
    print("  " .. tostring(e.created_at):sub(1, 16):gsub("T", " ") .. " / after " .. ui.money(e.balance_after_cents))
  end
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
  local to = (ui.ask("To (handle or ACC-123456)") or ""):gsub("^@", "")
  if to == "" then
    return nil
  end
  local amount = ui.dollars(ui.ask("Amount ($)"))
  if not amount then
    ui.bad("Enter an amount like 25.00")
    ui.pause()
    return nil
  end
  local memo = ui.ask("Memo (optional)") or ""
  local body = { from_account = from.id, amount_cents = amount, memo = memo, idempotency_key = ui.key() }
  if to:match("^ACC%-%d%d%d%d%d%d$") then
    body.to_account = to:upper()
  else
    body.to_handle = to:lower()
  end
  local res, err2 = httpc.request(cfg, "POST", "/v1/transfers", body, { key = token })
  if not res then
    ui.bad(tostring(err2.error))
    ui.pause()
    return err2
  end
  ui.good("Sent " .. ui.money(res.amount_cents) .. " to " .. to .. ".")
  print("From balance: " .. res.from.balance)
  print("Reference: " .. res.tx_id)
  ui.pause()
end

local function depositCheque(cfg, token)
  local me, err = profileOf(cfg, token)
  if not me then
    return err
  end
  ui.title("Deposit a cheque")
  local id = (ui.ask("Cheque number (CQ-...)") or ""):upper():gsub("%s", "")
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
  ui.good("Deposited " .. ui.money(res.amount_cents) .. ".")
  print("New balance: " .. res.account.balance)
  ui.pause()
end

local function redeemNote(cfg, token)
  local me, err = profileOf(cfg, token)
  if not me then
    return err
  end
  ui.title("Redeem an Emerald Note")
  local serial = (ui.ask("Serial (EN-...)") or ""):upper():gsub("%s", "")
  if serial == "" then
    return nil
  end
  local code = (ui.ask("Redeem code") or ""):upper():gsub("%s", "")
  local account = ui.accountPick(openAccounts(me.accounts))
  if not account then
    return nil
  end
  local res, err2 = httpc.request(cfg, "POST", "/v1/notes/redeem", { serial = serial, code = code, account_id = account.id }, { key = token })
  if not res then
    ui.bad(tostring(err2.error))
    ui.pause()
    return err2
  end
  ui.good("Redeemed " .. ui.money(res.amount_cents) .. " from " .. res.serial .. ".")
  print("New balance: " .. res.account.balance)
  ui.pause()
end

function M.run(cfg)
  while true do
    ui.title("ATM")
    ui.paint(colors.yellow, "Emerald Union of Credit")
    print("")
    local start = ui.menu({ "Sign in with debit card disk", "Credit card cash advance", "Stop" })
    if not start or start == 3 then
      return
    end
    if start == 2 then
      cashAdvance(cfg)
    else
      local token = signIn(cfg)
      if token then
        local handlers = { balances, history, send, depositCheque, redeemNote }
        while token do
          ui.title("ATM")
          print("Signed in. Pick an action.")
          local choice = ui.menu({ "Balances", "Recent activity", "Send money", "Deposit a cheque", "Redeem an Emerald Note", "Sign out" })
          if choice == 6 then
            pcall(httpc.request, cfg, "POST", "/v1/auth/logout", {}, { key = token })
            token = nil
          elseif choice and handlers[choice] then
            local err = handlers[choice](cfg, token)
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
