local httpc = require("lib.http")
local ui = require("lib.ui")
local carddisk = require("lib.disk")
local M = {}

local KIND_NAMES = { debit = "Emerald Card (debit)", credit = "Credit Card", credit_plus = "Credit Plus" }
local COLORS = { debit = "GREEN", credit = "BLUE", credit_plus = "GOLD" }

local function signIn(cfg)
  while true do
    ui.title("Card Desk")
    ui.paint(colors.yellow, "Emerald Union of Credit")
    print("")
    local handle = (ui.ask("Member handle") or ""):gsub("^@", "")
    if handle == "" then
      return nil
    end
    local body = { handle = handle, password = ui.secret("Password") or "" }
    local res, err = httpc.request(cfg, "POST", "/v1/auth/login", body, { anon = true })
    if not res and err and err.code == "totp_required" then
      body.totp = ui.ask("6-digit code") or ""
      res, err = httpc.request(cfg, "POST", "/v1/auth/login", body, { anon = true })
    end
    if res then
      return res.session
    end
    ui.bad(tostring(err and err.error or "Sign-in failed."))
    ui.pause()
  end
end

local function writeDisk(cfg, token)
  if not peripheral.find("drive") then
    ui.bad("No disk drive found.")
    ui.pause()
    return
  end
  local cards, err = httpc.request(cfg, "GET", "/v1/cards", nil, { key = token })
  if not cards then
    ui.bad(tostring(err.error))
    ui.pause()
    return
  end
  ui.title("Write a card disk")
  local usable = {}
  for _, c in ipairs(cards.cards) do
    if c.status ~= "cancelled" then
      table.insert(usable, c)
    end
  end
  if #usable == 0 then
    print("You have no card to write. Make a card in online banking first.")
    print("")
    ui.pause()
    return
  end
  for i, c in ipairs(usable) do
    print(i .. ". " .. (KIND_NAMES[c.kind] or c.kind) .. " " .. (c.label or "") .. " ...." .. c.last4 .. " (" .. COLORS[c.kind] .. " disk)" .. (c.status ~= "active" and (" [" .. c.status .. "]") or ""))
  end
  write("Card number: ")
  local card = usable[tonumber(read() or "")]
  if not card then
    return
  end
  print("")
  print("Put a " .. COLORS[card.kind] .. " floppy disk in the drive.")
  local confirm = (ui.ask("Write the disk now? (y/n)") or ""):lower()
  if confirm ~= "y" then
    return
  end
  local res, err2 = httpc.request(cfg, "POST", "/v1/cards/" .. card.id .. "/disk", {}, { key = token })
  if not res then
    ui.bad(tostring(err2.error))
    ui.pause()
    return
  end
  local written, werr = carddisk.write(res.card, res.card_key)
  if not written then
    ui.bad(tostring(werr or "Could not write the disk."))
    ui.pause()
    return
  end
  ui.good(COLORS[card.kind] .. " disk written for " .. (KIND_NAMES[card.kind] or card.kind) .. " ...." .. card.last4 .. ".")
  print("The old disk for this card no longer works.")
  print("The card PIN is needed for every use.")
  ui.pause()
end

function M.run(cfg)
  while true do
    ui.title("Card Desk")
    ui.paint(colors.yellow, "Emerald Union of Credit")
    print("")
    print("Write a card key on your floppy disk.")
    print("")
    local choice = ui.menu({ "Sign in and write a card disk", "Stop" })
    if not choice or choice == 2 then
      return
    end
    local token = signIn(cfg)
    if token then
      writeDisk(cfg, token)
      pcall(httpc.request, cfg, "POST", "/v1/auth/logout", {}, { key = token })
    end
  end
end

return M
