local httpc = require("lib.http")
local ui = require("lib.ui")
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

local function signIn(cfg)
  while true do
    ui.title("ATM")
    ui.paint(colors.yellow, "Emerald Union of Credit")
    print("")
    local choice = ui.menu({ "Sign in with card", "Sign in with handle", "Stop" })
    if not choice or choice == 3 then
      return nil
    end
    local res, err
    if choice == 1 then
      local number = (ui.ask("Card number") or ""):gsub("%s", "")
      local pin = ui.secret("PIN") or ""
      res, err = httpc.request(cfg, "POST", "/v1/cards/signin", { card_number = number, pin = pin }, { anon = true })
    else
      local handle = ui.ask("Handle") or ""
      local password = ui.secret("Password") or ""
      res, err = httpc.request(cfg, "POST", "/v1/auth/login", { handle = handle, password = password }, { anon = true })
      if not res and err and err.code == "totp_required" then
        local totp = ui.ask("6-digit code") or ""
        res, err = httpc.request(cfg, "POST", "/v1/auth/login", { handle = handle, password = password, totp = totp }, { anon = true })
      end
    end
    if res then
      return res.session
    end
    ui.bad(tostring(err and err.error or "Sign-in failed."))
    ui.pause()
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
    print((a.kind == "savings" and "Savings" or "Checking") .. " / " .. a.id)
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
  print(account.kind == "savings" and "Savings" or "Checking", account.id)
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
  local handlers = { balances, history, send, depositCheque, redeemNote }
  while true do
    local token = signIn(cfg)
    if not token then
      return
    end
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

return M
