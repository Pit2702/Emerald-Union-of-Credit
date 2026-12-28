local httpc = require("lib.http")
local ui = require("lib.ui")
local disk = require("lib.disk")
local sync = require("lib.sync")
local M = {}

local KIND_NAMES = { debit = "Emerald Card (debit)", credit = "Credit Card", credit_plus = "Credit Plus" }
local COLORS = { debit = "GREEN", credit = "BLUE", credit_plus = "GOLD" }

local function signIn(cfg)
  while true do
    ui.title("Mint sign-in")
    print("Staff sign-in for the mint and cheque desk.")
    local handle = ui.ask("Staff handle", { max = 32 }) or ""
    if handle == "" then
      return nil
    end
    local password = ui.secret("Password") or ""
    if password == "" then
      return nil
    end
    local totp = ui.ask("6-digit code", { digits = true, max = 6, optional = true }) or ""
    local res, err = httpc.request(cfg, "POST", "/v1/staff/login", { handle = handle, password = password, totp = totp }, { anon = true })
    if res then
      return res.session
    end
    ui.bad(tostring(err and err.error or "Sign-in failed."))
    if not ui.confirm("Try again?", "Try again", "Back") then
      return nil
    end
  end
end

local function showPrinted(title, lines, paperTitle)
  ui.title(title)
  for _, line in ipairs(lines) do
    print(line)
  end
  if ui.printPaper(paperTitle, lines) then
    ui.good("Sent to the printer.")
  else
    print("No printer found. Write the details down.")
  end
  ui.pause()
end

local function findMember(cfg, token, handleInput)
  local handle = (handleInput or ""):gsub("^@", ""):lower()
  if handle == "" then
    return nil
  end
  local found, err = httpc.request(cfg, "GET", "/v1/staff/members?q=" .. handle, nil, { key = token })
  if not found then
    return nil, err
  end
  local member = nil
  for _, m in ipairs(found.members) do
    if m.handle:lower() == handle then
      member = m
    end
  end
  if not member then
    return nil
  end
  local profile = httpc.request(cfg, "GET", "/v1/staff/members/" .. member.id, nil, { key = token })
  return profile or member
end

local function showProfile(profile)
  local tierName = profile.tier and profile.tier.name or (profile.member and profile.member.tier_id) or "Member"
  ui.paint(colors.yellow, "@" .. tostring(profile.member.handle) .. " / " .. tierName)
  print("Credit score: " .. tostring(profile.member.credit_score) .. (profile.member.mc_name and (" / " .. profile.member.mc_name) or ""))
  for _, a in ipairs(profile.accounts or {}) do
    print("  " .. a.kind .. " / " .. a.id .. " / " .. a.balance .. (a.status ~= "open" and (" (" .. a.status .. ")") or ""))
  end
end

local function chooseAccount(profile, title)
  local items = { { label = "Default checking", value = nil } }
  for _, a in ipairs(profile.accounts or {}) do
    if a.status == "open" then
      items[#items + 1] = { label = a.kind .. " " .. a.id .. " " .. a.balance, value = a.id }
    end
  end
  items[#items + 1] = { label = "Back", style = "ghost" }
  if title then print(title) end
  local n = ui.menu(items)
  local it = items[n]
  if not it or it.style == "ghost" then
    return false, nil
  end
  return true, it.value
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
  local items = {}
  for i, cents in ipairs(denoms) do
    items[i] = ui.money(cents)
  end
  items[#items + 1] = { label = "Back", style = "ghost" }
  print("Pick the note value.")
  local pick = ui.menu(items)
  local cents = denoms[pick]
  if not cents then
    return nil
  end
  local handle = ui.ask("Member handle", { max = 32 })
  if not handle or handle == "" then
    return nil
  end
  local profile, perr = findMember(cfg, token, handle)
  if not profile then
    ui.bad(tostring(perr and perr.error or "No member with that handle."))
    ui.pause()
    return nil
  end
  ui.title("Print an Emerald Note")
  print("Value: " .. ui.money(cents))
  showProfile(profile)
  if not ui.confirm("Print this note for this member?", "Print note", "Cancel") then
    return nil
  end
  local okAcc, account = chooseAccount(profile, "Account to use:")
  if not okAcc then
    return nil
  end
  local body = { handle = profile.member.handle, denomination_cents = cents, channel = "game" }
  if account then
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
  local handle = ui.ask("Member handle (drawer)", { max = 32 })
  if not handle or handle == "" then
    return nil
  end
  local profile, perr = findMember(cfg, token, handle)
  if not profile then
    ui.bad(tostring(perr and perr.error or "No member with that handle."))
    ui.pause()
    return nil
  end
  ui.title("Write a cheque")
  showProfile(profile)
  local payee = ui.ask("Pay to (handle)", { max = 32 })
  if not payee or payee == "" then
    return nil
  end
  local amount = ui.dollars(ui.ask("Amount ($)", { number = true, max = 12 }) or "")
  if not amount then
    ui.bad("Enter an amount like 40.00")
    ui.pause()
    return nil
  end
  local memo = ui.ask("Memo (optional)", { optional = true, max = 60 }) or ""
  local okAcc, account = chooseAccount(profile, "Draw on account:")
  if not okAcc then
    return nil
  end
  if not ui.confirm("Write this cheque for this member?", "Write cheque", "Cancel") then
    return nil
  end
  local body = { handle = profile.member.handle, payee_handle = payee, amount_cents = amount, memo = memo, channel = "game" }
  if account then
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

local function writeCardDisk(cfg, token)
  if not peripheral.find("drive") then
    ui.bad("No disk drive found.")
    ui.pause()
    return nil
  end
  ui.title("Write a card disk")
  local handle = (ui.ask("Member handle", { max = 32 }) or ""):gsub("^@", "")
  if handle == "" then
    return nil
  end
  local found, err = httpc.request(cfg, "GET", "/v1/staff/members?q=" .. handle, nil, { key = token })
  if not found then
    ui.bad(tostring(err.error))
    ui.pause()
    return err
  end
  local member = nil
  for _, m in ipairs(found.members) do
    if m.handle:lower() == handle:lower() then
      member = m
    end
  end
  if not member then
    ui.bad("No member with that handle.")
    ui.pause()
    return nil
  end
  local cards, err2 = httpc.request(cfg, "GET", "/v1/staff/members/" .. member.id .. "/cards", nil, { key = token })
  if not cards then
    ui.bad(tostring(err2.error))
    ui.pause()
    return err2
  end
  local items = {}
  for _, c in ipairs(cards.cards) do
    if c.status ~= "cancelled" then
      local status = c.pin_locked and "locked" or c.status
      items[#items + 1] = {
        label = (KIND_NAMES[c.kind] or c.kind) .. " " .. (c.label or "") .. " ...." .. c.last4 .. " (" .. COLORS[c.kind] .. ")" .. (status ~= "active" and (" [" .. status .. "]") or ""),
        value = c,
      }
    end
  end
  if #items == 0 then
    print("@" .. member.handle .. " has no card to write.")
    ui.pause()
    return nil
  end
  ui.title("Write a card disk")
  print("Cards of @" .. member.handle)
  items[#items + 1] = { label = "Back", style = "ghost" }
  local pick = ui.menu(items)
  local chosen = items[pick]
  local card = chosen and chosen.value
  if not card then
    return nil
  end
  if card.status == "frozen" then
    ui.bad("This card is frozen. The member must unfreeze it before a disk is written.")
    ui.pause()
    return nil
  end
  if card.pin_locked then
    ui.bad("This card is locked after wrong PIN tries. The member must unlock it first.")
    ui.pause()
    return nil
  end
  print("Put a " .. COLORS[card.kind] .. " floppy disk in the drive.")
  if not ui.confirm("Write the disk now?", "Write disk", "Cancel") then
    return nil
  end
  local res, err3 = httpc.request(cfg, "POST", "/v1/staff/cards/" .. card.id .. "/disk", { source = "game", label = os.getComputerLabel() or "Mint desk" }, { key = token })
  if not res then
    ui.bad(tostring(err3.error))
    ui.pause()
    return err3
  end
  local written, werr = disk.write(res.card, res.card_key)
  if not written then
    ui.bad(tostring(werr or "Could not write the disk."))
    ui.pause()
    return nil
  end
  ui.title("Card disk written")
  ui.good(COLORS[card.kind] .. " disk written for " .. (KIND_NAMES[card.kind] or card.kind) .. " ...." .. card.last4 .. " of @" .. member.handle .. ".")
  print("Give the disk to @" .. member.handle .. ". The old disk for this card no longer works.")
  ui.pause()
end

local function helpdeskTickets(cfg, token)
  while true do
    local data, err = httpc.request(cfg, "GET", "/v1/device/tickets", nil)
    if not data then
      ui.bad(tostring(err and err.error or "Tickets are not available."))
      ui.pause()
      return nil
    end
    ui.title("HelpDesk tickets")
    local list = {}
    local items = {}
    for _, t in ipairs(data.tickets) do
      if t.status ~= "closed" then
        table.insert(list, t)
        items[#items + 1] = {
          label = (t.priority and "[priority] " or "") .. "@" .. tostring(t.handle or "member") .. " / " .. t.subject .. " (" .. t.status .. ")",
          value = t,
        }
      end
    end
    if #list == 0 then
      print("No open HelpDesk tickets.")
      ui.pause()
      return nil
    end
    items[#items + 1] = { label = "Back", style = "ghost" }
    print("Pick a ticket.")
    local pick = ui.menu(items)
    local chosen = items[pick]
    local ticket = chosen and chosen.value
    if not ticket then
      return nil
    end
    local detail, derr = httpc.request(cfg, "GET", "/v1/device/tickets/" .. ticket.id, nil)
    if not detail then
      ui.bad(tostring(derr and derr.error or "Ticket not found."))
      ui.pause()
    else
      ui.title("Ticket " .. ticket.id)
      print("@" .. tostring(ticket.handle or "member") .. " / " .. ticket.subject .. " / " .. ticket.status)
      local first = math.max(1, #detail.messages - 5)
      for i = first, #detail.messages do
        local m = detail.messages[i]
        local who = m.author_type == "staff" and "HelpDesk" or ("@" .. tostring(m.author_handle or "member"))
        print(who .. " (" .. tostring(m.created_at):sub(1, 16):gsub("T", " ") .. "): " .. m.body)
      end
      if ticket.status ~= "closed" then
        local choice = ui.menu({ "Reply", "Reply and close", "Close without reply", { label = "Back", style = "ghost" } })
        if choice == 1 or choice == 2 then
          local reply = ui.ask("Reply", { optional = true, max = 200 })
          if reply and reply ~= "" then
            local res, rerr = httpc.request(cfg, "POST", "/v1/device/tickets/" .. ticket.id .. "/messages", { message = reply, close = choice == 2 }, { key = token })
            if res then
              ui.good("Reply sent.")
            else
              ui.bad(tostring(rerr and rerr.error or "Reply failed."))
            end
            ui.pause()
          end
        elseif choice == 3 then
          local res, rerr = httpc.request(cfg, "POST", "/v1/device/tickets/" .. ticket.id .. "/messages", { message = "Ticket closed by staff at the mint desk.", close = true }, { key = token })
          if res then
            ui.good("Ticket closed.")
          else
            ui.bad(tostring(rerr and rerr.error or "Close failed."))
          end
          ui.pause()
        elseif choice == 4 then
          return nil
        end
      else
        ui.pause()
      end
    end
  end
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
    while true do ui.pause() end
  end
  local state = { cursor = 0 }
  local handlers = { issueNote, writeCheque, writeCardDisk, helpdeskTickets, recentNotes, recentCheques }
  while true do
    local token = signIn(cfg)
    local keep = true
    while keep and token do
      ui.title("Mint and cheque desk")
      print("Signed in to the Core.")
      local res = sync.sync(cfg, state)
      if res and sync.show(res) then
        ui.pause()
      end
      ui.title("Mint and cheque desk")
      print("Signed in to the Core.")
      local choice = ui.menu({ "Print an Emerald Note", "Write a cheque", "Write a card disk", "HelpDesk tickets", "Recent Emerald Notes", "Recent cheques", "Sign out" })
      if choice == 7 then
        pcall(httpc.request, cfg, "POST", "/v1/auth/logout", {}, { key = token })
        token = nil
        keep = false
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
