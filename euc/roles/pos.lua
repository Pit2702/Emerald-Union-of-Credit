local httpc = require("lib.http")
local ui = require("lib.ui")
local carddisk = require("lib.disk")
local sync = require("lib.sync")
local M = {}

local LOG_PATH = "euc-pos-log.csv"

local function appendLog(line)
  local ok = pcall(function()
    local exists = fs.exists(LOG_PATH)
    local f = fs.open(LOG_PATH, exists and "a" or "w")
    if not f then
      return
    end
    if not exists then
      f.writeLine("time,amount_cents,card_last4,status,tx_id")
    end
    f.writeLine(line)
    f.close()
  end)
  return ok
end

local function stamp()
  return os.date("!%Y-%m-%dT%H:%M:%SZ")
end

local function summary(cfg)
  local res = httpc.request(cfg, "GET", "/v1/device/pos/summary", nil)
  return res
end

local function showMessages(res)
  if not res then return end
  local shown = false
  if res.notice_of_day and res.notice_of_day ~= "" and res.notice_of_day ~= sync.lastNotice then
    sync.lastNotice = res.notice_of_day
    ui.paint(colors.yellow, "Notice of the day")
    print(res.notice_of_day)
    shown = true
  end
  for _, ev in ipairs(res.events or {}) do
    if ev.kind == "staff_message" or ev.kind == "ticket_new" or ev.kind == "ticket_priority" or ev.kind == "ticket_reply" or ev.kind == "notice" then
      ui.paint(colors.yellow, tostring(ev.title or "Message"))
      print(tostring(ev.body or ""))
      shown = true
    end
  end
  if shown then ui.pause() end
end

function M.run(cfg)
  if not cfg.deviceKey then
    ui.title("Pocket POS")
    ui.bad("This pocket computer is not paired. Run the EUC installer.")
    while true do ui.pause() end
  end
  local state = { cursor = 0 }
  while true do
    local gate = sync.sync(cfg, state)
    if gate then
      if gate.suspended then
        sync.waitUnsuspended(cfg, state, "Pocket POS")
      else
        ui.title("Pocket POS")
        showMessages(gate)
      end
    end
    ui.title("Pocket POS")
    ui.paint(colors.yellow, "Emerald Union of Credit")
    local today = summary(cfg)
    if today and today.ok ~= false then
      print("Today: " .. tostring(today.today) .. " from " .. tostring(today.count) .. " card payments.")
    end
    if today and today.notice_of_day and today.notice_of_day ~= "" then
      ui.paint(colors.yellow, "Notice of the day")
      print(today.notice_of_day)
    end
    print("Card payments go to your corporation business account.")
    local amountText = ui.ask("Amount ($)", { number = true, max = 12 })
    if amountText == nil then
      ui.pause()
    else
      local amount = ui.dollars(amountText)
      if not amount then
        ui.bad("Enter an amount like 12.50")
        ui.pause()
      else
        local card = carddisk.read()
        local body = {
          pin = "",
          amount_cents = amount,
          idempotency_key = ui.key(),
        }
        local go = true
        local express = nil
        if card then
          body.card_key = card.key
          local looked, lerr = httpc.request(cfg, "POST", "/v1/cards/lookup", { card_key = card.key }, { anon = true })
          ui.title("Card payment")
          if looked and looked.holder then
            print("Hello, " .. tostring(looked.holder.name) .. " (@" .. tostring(looked.holder.handle) .. ")")
            print("Card: " .. tostring(looked.card.kind) .. " ...." .. tostring(looked.card.last4))
            local ex = looked.express
            if ex and ex.enabled and amount <= ex.max_cents and ex.remaining > 0 then
              express = ex
              print("ExpressPay: no PIN needed. " .. tostring(ex.remaining) .. " of " .. tostring(ex.max_consecutive) .. " payments left in a row.")
            end
            go = ui.confirm("Charge this card?", "Charge card", "Cancel")
          else
            ui.bad("This card disk could not be read: " .. tostring(lerr and lerr.error or "unknown card"))
            go = false
          end
        else
          ui.title("Card payment")
          print("No card disk in the drive. Enter the card number.")
          body.card_number = (ui.ask("Card number", { digits = true, max = 19 }) or ""):gsub("%s", "")
          if body.card_number == "" then go = false end
        end
        if go then
          if express then
            body.pin = ""
          else
            body.pin = ui.secret("PIN", { digits = true, max = 4 }) or ""
          end
          local memo = ui.ask("Memo (optional)", { optional = true, max = 60 }) or ""
          body.memo = memo
          local paid, err = httpc.request(cfg, "POST", "/v1/pos/pay", body)
          if paid then
            ui.title("Payment complete")
            ui.good("PAID " .. paid.amount)
            print("Card: **** " .. tostring(paid.card and paid.card.last4 or ""))
            if paid.account_balance_cents then
              print("Your balance: " .. ui.money(paid.account_balance_cents))
            elseif paid.credit_balance_cents then
              print("Credit balance: " .. ui.money(paid.credit_balance_cents))
            end
            if paid.replayed then
              print("Repeated request: charged once.")
            end
            appendLog(stamp() .. "," .. tostring(amount) .. "," .. tostring(paid.card and paid.card.last4 or "") .. ",paid," .. tostring(paid.tx_id or ""))
          else
            ui.title("Payment declined")
            ui.bad("Declined: " .. tostring(err.error))
            appendLog(stamp() .. "," .. tostring(amount) .. "," .. tostring(card and card.last4 or "") .. ",declined,")
          end
        end
        ui.pause()
        local after = sync.sync(cfg, state)
        if after then
          ui.title("Pocket POS")
          showMessages(after)
        end
      end
    end
  end
end

return M
