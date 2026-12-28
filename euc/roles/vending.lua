local httpc = require("lib.http")
local ui = require("lib.ui")
local carddisk = require("lib.disk")
local sync = require("lib.sync")
local M = {}

local function pulseDispenser()
  if redstone and redstone.setOutput then
    pcall(redstone.setOutput, "back", true)
    ui.sleep(0.3)
    pcall(redstone.setOutput, "back", false)
  end
end

local function loadCatalog(cfg)
  local res, err = httpc.request(cfg, "GET", "/v1/device/vending/catalog", nil)
  if not res then
    return nil, err
  end
  if res.ok == false then
    return nil, res
  end
  return res
end

local function showCatalog(cat, note, noteKind)
  ui.title(tostring(cat.device and cat.device.label or "Vending machine"))
  ui.paint(colors.yellow, "Emerald Union of Credit")
  print("Operator: " .. tostring(cat.corporation and cat.corporation.name or "-"))
  if cat.notice_of_day and cat.notice_of_day ~= "" then
    print("Notice: " .. tostring(cat.notice_of_day))
  end
  if note then
    if noteKind == "ok" then
      ui.good(note)
    else
      ui.bad(note)
    end
  end
  if #(cat.products or {}) == 0 then
    print("No items for sale yet.")
  end
  print("Tap an item to buy. Pay with any Emerald card.")
end

local function buy(cfg, cat, product)
  ui.title("Buy " .. product.name)
  print(product.name .. " / " .. ui.money(product.price_cents))
  print("Sold by " .. tostring(cat.corporation and cat.corporation.name or "the business") .. ".")
  local body = { product_id = product.id, pin = "", idempotency_key = ui.key() }
  local card = carddisk.read()
  local express = nil
  if card then
    body.card_key = card.key
    local looked = httpc.request(cfg, "POST", "/v1/cards/lookup", { card_key = card.key }, { anon = true })
    if not looked or not looked.holder then
      ui.bad("This card disk could not be read: " .. tostring((looked and looked.error) or "unknown card"))
      ui.pause()
      return false, "Card disk was not accepted."
    end
    print("Hello, " .. tostring(looked.holder.name) .. " (@" .. tostring(looked.holder.handle) .. ")")
    print("Card: " .. tostring(looked.card.kind) .. " ...." .. tostring(looked.card.last4))
    local ex = looked.express
    if ex and ex.enabled and product.price_cents <= ex.max_cents and ex.remaining > 0 then
      express = ex
      print("ExpressPay: no PIN needed. " .. tostring(ex.remaining) .. " of " .. tostring(ex.max_consecutive) .. " payments left in a row.")
    end
  else
    print("No card disk in the drive. Enter the card number.")
    local number = (ui.ask("Card number", { digits = true, max = 19 }) or ""):gsub("%s", "")
    if number == "" then
      return false, "Purchase cancelled."
    end
    body.card_number = number
  end
  if not ui.confirm("Pay " .. ui.money(product.price_cents) .. " for " .. product.name .. "?", "Pay now", "Cancel") then
    return false, "Purchase cancelled."
  end
  if express then
    body.pin = ""
  else
    local pin = ui.secret("Card PIN", { digits = true, max = 4 })
    if pin == nil or pin == "" then
      return false, "Purchase cancelled."
    end
    body.pin = pin
  end
  local res, err = httpc.request(cfg, "POST", "/v1/vending/buy", body)
  if not res then
    local message = tostring(err and err.error or "Payment failed.")
    ui.title("Payment declined")
    ui.bad(message)
    ui.pause()
    return false, message
  end
  ui.title("Sale complete")
  ui.good("PAID " .. tostring(res.amount))
  local itemName = tostring(res.sale and res.sale.item_name or product.name)
  local pickup = tostring(res.sale and res.sale.pickup_code or "-")
  print("Item: " .. itemName)
  print("Pickup code: " .. pickup)
  if res.account_balance_cents then
    print("Your balance: " .. ui.money(res.account_balance_cents))
  elseif res.credit_balance_cents then
    print("Credit balance: " .. ui.money(res.credit_balance_cents))
  end
  if res.replayed then
    print("Repeated request: charged once.")
  end
  pulseDispenser()
  if ui.printerReady() then
    local lines = {
      "EMERALD UNION OF CREDIT",
      "VENDING SALE",
      tostring(cat.device and cat.device.label or "Vending machine"),
      tostring(cat.corporation and cat.corporation.name or ""),
      "",
      "Item: " .. itemName,
      "Amount: " .. tostring(res.amount),
      "Pickup code: " .. pickup,
      "Card: **** " .. tostring(res.card and res.card.last4 or ""),
      "Reference: " .. tostring(res.tx_id or ""),
    }
    ui.printPaper("EUC Vending Sale", lines)
  end
  ui.pause()
  return true, "Sold " .. itemName .. " for " .. tostring(res.amount) .. ". Pickup code " .. pickup .. "."
end

local function machineLoop(cfg, state)
  while true do
    local gate = sync.sync(cfg, state)
    if gate then
      if gate.suspended then
        sync.waitUnsuspended(cfg, state, "Vending machine")
      end
      if sync.show(gate) then
        ui.pause()
      end
    end
    local cat, err = loadCatalog(cfg)
    if not cat then
      ui.title("Vending machine")
      ui.paint(colors.yellow, "Emerald Union of Credit")
      ui.bad("This machine is not ready: " .. tostring(err and err.error or "unknown error"))
      print("The machine must be linked to a business account and connected to the Core.")
      ui.pause("Try again")
    else
      local note, noteKind = nil, nil
      local run = true
      while run do
        showCatalog(cat, note, noteKind)
        local items = {}
        for _, p in ipairs(cat.products or {}) do
          local stock = tostring(p.stock)
          local label = tostring(p.name) .. "  " .. ui.money(p.price_cents) .. "  " .. (p.stock > 0 and (stock .. " left") or "SOLD OUT")
          items[#items + 1] = { label = label, value = p }
        end
        items[#items + 1] = { label = "Refresh", style = "ghost", value = "refresh" }
        local choice = ui.menu(items)
        local picked = choice and items[choice]
        if not picked then
          run = false
        elseif picked.value == "refresh" then
          local fresh, ferr = loadCatalog(cfg)
          if fresh then
            cat = fresh
            note, noteKind = nil, nil
          else
            note = tostring(ferr and ferr.error or "Core is not reachable.")
            noteKind = "err"
          end
        else
          local p = picked.value
          if p.stock <= 0 then
            note = p.name .. " is sold out."
            noteKind = "err"
            local fresh = loadCatalog(cfg)
            if fresh then cat = fresh end
          else
            local ok, message = buy(cfg, cat, p)
            note = message
            noteKind = ok and "ok" or "err"
            local fresh = loadCatalog(cfg)
            if fresh then cat = fresh end
          end
        end
      end
    end
  end
end

function M.run(cfg)
  if not cfg.deviceKey then
    ui.title("Vending machine")
    ui.bad("This vending machine is not paired. Run the EUC installer.")
    while true do
      ui.pause()
    end
  end
  local state = { cursor = 0 }
  ui.onMonitor(function()
    machineLoop(cfg, state)
  end)
end

return M
