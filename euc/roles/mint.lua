local httpc = require("lib.http")
local ui = require("lib.ui")
local M = {}

local function signIn(cfg)
  while true do
    ui.title("Mint sign-in")
    print("Staff sign-in for the mint and cheque desk.")
    print("")
    local handle = ui.ask("Staff handle")
    if not handle or handle == "" then
      return nil
    end
    local password = ui.secret("Password") or ""
    local totp = ui.ask("6-digit code") or ""
    local res, err = httpc.request(cfg, "POST", "/v1/staff/login", { handle = handle, password = password, totp = totp }, { anon = true })
    if res then
      return res.session
    end
    ui.bad(tostring(err and err.error or "Sign-in failed."))
    ui.pause()
  end
end

local function showPrinted(title, lines, paperTitle)
  ui.title(title)
  for _, line in ipairs(lines) do
    print(line)
  end
  print("")
  if ui.printPaper(paperTitle, lines) then
    ui.good("Sent to the printer.")
  else
    print("No printer found. Write the details down.")
  end
  ui.pause()
end

local function issueNote(cfg, token)
  local data, err = httpc.request(cfg, "GET", "/v1/staff/notes?limit=1", nil, { key = token })
  if not data then
    ui.bad(tostring(err.error))
    ui.pause()
    return err
  end
  local denoms = data.denominations or {}
  ui.title("Print an Emerald Note")
  for i, cents in ipairs(denoms) do
    print(i .. ". " .. ui.money(cents))
  end
  write("Note value number: ")
  local cents = denoms[tonumber(read() or "")]
  if not cents then
    return nil
  end
  local handle = ui.ask("Member handle")
  if not handle or handle == "" then
    return nil
  end
  local account = ui.ask("Account id (empty for their checking)") or ""
  local body = { handle = handle, denomination_cents = cents }
  if account ~= "" then
    body.account_id = account
  end
  local res, err2 = httpc.request(cfg, "POST", "/v1/staff/notes", body, { key = token })
  if not res then
    ui.bad(tostring(err2.error))
    ui.pause()
    return err2
  end
  local lines = {
    "EMERALD UNION OF CREDIT",
    "EMERALD NOTE",
    "Value: " .. res.note.denomination,
    "Serial: " .. res.note.serial,
    "Series: " .. res.note.series,
    "Redeem code: " .. res.note.code,
    "Holder: @" .. tostring(res.holder),
    "",
    "Redeem with the serial and code in a member account or at an ATM.",
  }
  ui.title("Emerald Note")
  for _, line in ipairs(lines) do
    print(line)
  end
  print("")
  if ui.printPaper("Emerald Note " .. res.note.serial, lines) then
    ui.good("Sent to the printer.")
  else
    print("No printer found. Write the details down.")
  end
  print("New account balance: " .. res.account.balance)
  ui.pause()
end

local function writeCheque(cfg, token)
  ui.title("Write a cheque")
  local handle = ui.ask("Member handle (drawer)")
  if not handle or handle == "" then
    return nil
  end
  local payee = ui.ask("Pay to (handle)")
  if not payee or payee == "" then
    return nil
  end
  local amount = ui.dollars(ui.ask("Amount ($)"))
  if not amount then
    ui.bad("Enter an amount like 40.00")
    ui.pause()
    return nil
  end
  local memo = ui.ask("Memo (optional)") or ""
  local account = ui.ask("Draw on account (empty for their checking)") or ""
  local body = { handle = handle, payee_handle = payee, amount_cents = amount, memo = memo }
  if account ~= "" then
    body.account_id = account
  end
  local res, err = httpc.request(cfg, "POST", "/v1/staff/cheques", body, { key = token })
  if not res then
    ui.bad(tostring(err.error))
    ui.pause()
    return err
  end
  local cheque = res.cheque
  local lines = {
    "EMERALD UNION OF CREDIT",
    "CHEQUE",
    "No: " .. cheque.id,
    "Pay to: @" .. cheque.payee_handle,
    "Amount: " .. cheque.amount,
  }
  if cheque.memo and cheque.memo ~= "" then
    table.insert(lines, "Memo: " .. cheque.memo)
  end
  table.insert(lines, "Series: " .. cheque.series)
  table.insert(lines, "Drawer: @" .. cheque.issuer_handle)
  table.insert(lines, "Account: " .. cheque.issuer_account_id)
  table.insert(lines, "")
  table.insert(lines, "The payee deposits this cheque in their account.")
  table.insert(lines, "It expires 180 days after it was written.")
  showPrinted("Cheque", lines, "EUC Cheque " .. cheque.id)
end

local function recentNotes(cfg, token)
  local data, err = httpc.request(cfg, "GET", "/v1/staff/notes?limit=10", nil, { key = token })
  if not data then
    ui.bad(tostring(err.error))
    ui.pause()
    return err
  end
  ui.title("Recent Emerald Notes")
  if #data.notes == 0 then
    print("No notes yet.")
  end
  for _, note in ipairs(data.notes) do
    print(note.serial .. " / " .. note.denomination .. " / " .. note.status .. " / @" .. tostring(note.holder or "?"))
  end
  ui.pause()
end

local function recentCheques(cfg, token)
  local data, err = httpc.request(cfg, "GET", "/v1/staff/cheques?limit=10", nil, { key = token })
  if not data then
    ui.bad(tostring(err.error))
    ui.pause()
    return err
  end
  ui.title("Recent cheques")
  if #data.cheques == 0 then
    print("No cheques yet.")
  end
  for _, c in ipairs(data.cheques) do
    print((c.id or "") .. " / @" .. tostring(c.issuer_handle or "?") .. " to @" .. c.payee_handle .. " / " .. c.amount .. " / " .. c.status)
  end
  ui.pause()
end

function M.run(cfg)
  if not cfg.deviceKey then
    ui.title("Mint")
    ui.bad("This computer is not paired. Run the EUC installer.")
    return
  end
  local handlers = { issueNote, writeCheque, recentNotes, recentCheques }
  while true do
    local token = signIn(cfg)
    if not token then
      return
    end
    local keep = true
    while keep and token do
      ui.title("Mint and cheque desk")
      print("Signed in to the Core.")
      local choice = ui.menu({ "Print an Emerald Note", "Write a cheque", "Recent Emerald Notes", "Recent cheques", "Sign out" })
      if choice == 5 then
        pcall(httpc.request, cfg, "POST", "/v1/auth/logout", {}, { key = token })
        token = nil
      elseif choice and handlers[choice] then
        local err = handlers[choice](cfg, token)
        if err and (err.code == "unauthorized" or err.code == "forbidden") then
          ui.bad("Session ended. Sign in again.")
          ui.pause()
          token = nil
        end
      end
    end
  end
end

return M
