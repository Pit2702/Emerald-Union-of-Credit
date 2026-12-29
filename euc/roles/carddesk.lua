local httpc = require("lib.http")
local ui = require("lib.ui")
local disk = require("lib.disk")
local sync = require("lib.sync")
local M = {}

local KIND_NAMES = { debit = "Emerald Card (debit)", credit = "Credit Card Classic", credit_plus = "Credit Card Plus" }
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
      return { token = res.session, member = res.member }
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

local function pickCard(cfg, token)
  local cards, err = httpc.request(cfg, "GET", "/v1/cards", nil, { key = token })
  if not cards then
    ui.bad(tostring(err.error))
    ui.pause()
    return nil
  end
  local items = {}
  for _, c in ipairs(cards.cards) do
    if c.status ~= "cancelled" then
      local status = statusText(c)
      local label = (KIND_NAMES[c.kind] or c.kind) .. " " .. (c.label or "") .. " ...." .. c.last4 .. " (" .. COLORS[c.kind] .. ")" .. (status ~= "active" and (" [" .. status .. "]") or "")
      items[#items + 1] = { label = label, value = c }
    end
  end
  if #items == 0 then
    print("You have no card yet. Make a card in online banking first.")
    ui.pause()
    return nil
  end
  print("Pick your card.")
  items[#items + 1] = { label = "Back", style = "ghost" }
  local pick = ui.menu(items)
  local chosen = items[pick]
  local card = chosen and chosen.value
  if not card then
    return nil
  end
  if card.status == "frozen" then
    ui.bad("This card is frozen. Unfreeze it in online banking or at a branch before a disk is written.")
    ui.pause()
    return nil
  end
  if card.pin_locked then
    ui.bad("This card is locked after wrong PIN tries. Unlock it in online banking before a disk is written.")
    ui.pause()
    return nil
  end
  return card
end

local function diskName(card, kind, member)
  local name = tostring((card and card.label) or ""):gsub("^%s+", ""):gsub("%s+$", "")
  if name == "" then
    name = KIND_NAMES[kind] or tostring(kind or "Card")
  end
  local holder = ""
  if member then
    holder = tostring(member.mc_name or "")
    if holder == "" and member.handle and member.handle ~= "" then
      holder = "@" .. tostring(member.handle)
    end
  end
  if holder == "" then
    return name:sub(1, 64)
  end
  return (name .. " - " .. holder):sub(1, 64)
end

local function writeDiskNow(res, kind, member)
  local written, werr = disk.write(res.card, res.card_key)
  if not written then
    ui.bad(tostring(werr or "Could not write the disk."))
    ui.pause()
    return false
  end
  local label = diskName(res.card, kind, member)
  local named = disk.setLabel(label)
  ui.title("Card disk written")
  ui.good(COLORS[kind] .. " disk written for " .. (KIND_NAMES[kind] or kind) .. " ...." .. tostring(res.card.last4) .. ".")
  print("Disk name: " .. label)
  if not named then
    ui.bad("The disk could not be renamed.")
  end
  print("The old disk for this card no longer works.")
  print("The card PIN is needed for every use.")
  ui.pause()
  return true
end

local function writeDisk(cfg, token, member)
  if not peripheral.find("drive") then
    ui.bad("No disk drive found.")
    ui.pause()
    return
  end
  local card = pickCard(cfg, token)
  if not card then
    return
  end
  if not fs.exists("disk") then
    ui.title("Card ...." .. card.last4)
    print("Put a " .. COLORS[card.kind] .. " floppy disk in the drive.")
    print("Then pick this card again to write the disk.")
    ui.pause()
    return
  end
  local res, err = httpc.request(cfg, "POST", "/v1/cards/" .. card.id .. "/disk", { source = "carddesk", label = computerLabel() }, { key = token })
  if not res then
    ui.bad(tostring(err.error))
    ui.pause()
    return
  end
  writeDiskNow(res, card.kind, member)
end

local function replaceCard(cfg, token, member)
  if not peripheral.find("drive") then
    ui.bad("No disk drive found.")
    ui.pause()
    return
  end
  local card = pickCard(cfg, token)
  if not card then
    return
  end
  ui.title("Replace a lost card")
  print("A lost card is cancelled. A new card is made for the same account.")
  if card.kind == "credit_plus" then
    print("Credit Card Plus card replacement is free.")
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
  writeDiskNow(res, card.kind, member)
end

function M.run(cfg)
  local state = { cursor = 0 }
  while true do
    local sres = sync.sync(cfg, state)
    if sres then
      if sres.suspended then
        sync.waitUnsuspended(cfg, state, "Card Desk")
      elseif sync.show(sres) then
        ui.pause()
      end
    end
    ui.title("Card Desk")
    ui.paint(colors.yellow, "Emerald Union of Credit")
    print("Write a card key on your floppy disk, or replace a lost card.")
    local choice = ui.menu({ "Write a card disk", "Replace a lost card and write a new disk" })
    if choice == 1 or choice == 2 then
      local auth = signIn(cfg)
      if auth then
        local token = auth.token
        if choice == 1 then
          writeDisk(cfg, token, auth.member)
        else
          replaceCard(cfg, token, auth.member)
        end
        httpc.logout(cfg, token)
      end
    end
  end
end

return M
