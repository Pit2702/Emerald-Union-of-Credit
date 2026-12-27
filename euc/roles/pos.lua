local httpc = require("lib.http")
local ui = require("lib.ui")
local M = {}

function M.run(cfg)
  if not cfg.deviceKey then
    ui.title("Pocket POS")
    ui.bad("This pocket computer is not paired. Run the EUC installer.")
    return
  end
  while true do
    ui.title("Pocket POS")
    ui.paint(colors.yellow, "Emerald Union of Credit")
    print("Card payments go to your checking account.")
    print("")
    local amount = ui.dollars(ui.ask("Amount ($)"))
    if not amount then
      ui.bad("Enter an amount like 12.50")
      ui.pause()
    else
      local number = (ui.ask("Card number") or ""):gsub("%s", "")
      local pin = ui.secret("PIN") or ""
      local memo = ui.ask("Memo (optional)") or ""
      local res, err = httpc.request(cfg, "POST", "/v1/pos/pay", {
        card_number = number,
        pin = pin,
        amount_cents = amount,
        memo = memo,
        idempotency_key = ui.key(),
      })
      if res then
        ui.good("PAID " .. res.amount)
        print("Card: **** " .. tostring(res.card and res.card.last4 or ""))
        print("Your balance: " .. ui.money(res.account_balance_cents))
        if res.replayed then
          print("Repeated request: charged once.")
        end
      else
        ui.bad("Declined: " .. tostring(err.error))
      end
      ui.pause()
    end
  end
end

return M
