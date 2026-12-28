local httpc = require("lib.http")
local ui = require("lib.ui")
local disk = require("lib.disk")
local M = {}

local KIND_NAMES = { debit = "Emerald Card (debit)", credit = "Credit Card", credit_plus = "Credit Plus" }
local COLORS = { debit = "GREEN", credit = "BLUE", credit_plus = "GOLD" }

local function computerLabel()
  return os.getComputerLabel() or "Card Desk"
end

local function signIn(cfg)
  while true do
    ui.title("Card Desk")
    ui.paint(colors.yellow, "Emerald Union of Credit")
    local handle = (ui.ask("Member handle", { max = 32 }) or ""):gsub("^@", "")
    if handle == "" then
      return nil
    end
    local password = ui.secret("Password") or ""
    if password == "" then
      return nil
    end
    local body = { handle = handle, password = password }
    local res, err = httpc.request(cfg, "POST", "/v1/auth/login", body, { anon = true })
    if not res and err and err.code == "totp_required" then
      body.totp = ui.ask("6-digit code", { digits = true, max = 6 }) or ""
      res, err = httpc.request(cfg, "POST", "/v1/auth/login", body, { anon = true })
    end
    if res then
      return res.session
    end
    ui.bad(tostring(err and err.error or "Sign-in failed."))
    if not ui.confirm("Try again?", "Try again", "Back") then
      return nil
    end
  end
end

local function statusText(card)
  if card.pin_locked then
    return "locked"
  end
  return tostring(card.status or "active")
end

local function writeDiskNow(cfg, token, card, res, kind)
  local written, werr = disk.write(res.card, res.card_key)
  if not written then
    ui.bad(tostring(werr or "Could not write the disk."))
    ui.pause()
    return
  end
  ui.title("Card disk written")
  ui.good(COLORS[kind] .. " disk written for " .. (KIND_NAMES[kind] or kind) .. " ...." .. tostring(res.card.last4) .. ".")
  print("The old disk for this card no longer works.")
  print("The card PIN is needed for every use.")
  ui.pause()
end

local function replaceAndWrite(cfg, token, card)
  ui.title("Replace a lost card")
  print("A lost card is cancelled. A new card is made with the same account.")
  if card.kind == "credit_plus" then
    print("Credit Plus card replacement is free.")
  else
    print("The card fee comes from your checking account.")
  end
  local newPin = ui.secret("New card PIN (4 digits)", { digits = true, max = 4 }) or ""
  if not newPin:match("^%d%d%d%d$") then
    ui.bad("The PIN must be 4 digits.")
    ui.pause()
    return
  end
  local again = ui.secret("New card PIN again", { digits = true, max = 4 }) or ""
  if again ~= newPin then
    ui.bad("The two PINs do not match.")
    ui.pause()
    return
  end
  print("Put a " .. COLORS[card.kind] .. " floppy disk in the drive.")
  if not ui.confirm("Replace the card and write the disk now?", "Replace and write", "Cancel") then
    return
  end
  local res, err = httpc.request(cfg, "POST", "/v1/cards/" .. card.id .. "/replace-disk", { pin = newPin, label = computerLabel() }, { key = token })
  if not res then
    ui.bad(tostring(err.error))
    ui.pause()
    return
  end
  ui.title("Card replaced")
  ui.good("New card ...." .. tostring(res.card.last4) .. " is active. The old card is cancelled.")
  writeDiskNow(cfg, token, res.card, res, card.kind)
end

local function writeDisk(cfg, token)
  if not peripheral.find("drive") then
    ui.bad("No disk drive found.")
    ui.pause()
    return
  end
  ui.title("Write a card disk")
  local cards, err = httpc.request(cfg, "GET", "/v1/cards", nil, { key = token })
  if not cards then
    ui.bad(tostring(err.error))
    ui.pause()
    return
  end
  local usable = {}
  local items = {}
  for _, c in ipairs(cards.cards) do
    if c.status ~= "cancelled" then
      table.insert(usable, c)
      local status = statusText(c)
      local label = (KIND_NAMES[c.kind] or c.kind) .. " " .. (c.label or "") .. " ...." .. c.last4 .. " (" .. COLORS[c.kind] .. ")" .. (status ~= "active" and (" [" .. status .. "]") or "")
      items[#items + 1] = { label = label, value = c }
    end
  end
  if #usable == 0 then
    print("You have no card to write. Make a card in online banking first.")
    ui.pause()
    return
  end
  print("Pick a card to write or replace.")
  items[#items + 1] = { label = "Back", style = "ghost" }
  local pick = ui.menu(items)
  local chosen = items[pick]
  local card = chosen and chosen.value
  if not card then
    return
  end
  if card.status == "frozen" then
    ui.bad("This card is frozen. Unfreeze it in online banking or at a branch before a disk is written.")
    ui.pause()
    return
  end
  if card.pin_locked then
    ui.bad("This card is locked after wrong PIN tries. Unlock it in online banking before a disk is written.")
    ui.pause()
    return
  end
  ui.title("Card ...." .. card.last4)
  print((KIND_NAMES[card.kind] or card.kind) .. " " .. (card.label or ""))
  print("Put a " .. COLORS[card.kind] .. " floppy disk in the drive.")
  local choice = ui.menu({ "Write a disk for this card", "Card is lost: replace the card and write a new disk", { label = "Back", style = "ghost" } })
  if choice == 2 then
    replaceAndWrite(cfg, token, card)
  elseif choice == 3 then
    return
  else
    if not ui.confirm("Write the disk now?", "Write disk", "Cancel") then
      return
    end
    local res, err2 = httpc.request(cfg, "POST", "/v1/cards/" .. card.id .. "/disk", { source = "carddesk", label = computerLabel() }, { key = token })
    if not res then
      ui.bad(tostring(err2.error))
      ui.pause()
      return
    end
    writeDiskNow(cfg, token, card, res, card.kind)
  end
end

function M.run(cfg)
  while true do
    ui.title("Card Desk")
    ui.paint(colors.yellow, "Emerald Union of Credit")
    print("Write a card key on your floppy disk, or replace a lost card.")
    local choice = ui.menu({ "Sign in and write a card disk" })
    if choice == 1 then
      local token = signIn(cfg)
      if token then
        writeDisk(cfg, token)
        pcall(httpc.request, cfg, "POST", "/v1/auth/logout", {}, { key = token })
      end
    end
  end
end

return M
