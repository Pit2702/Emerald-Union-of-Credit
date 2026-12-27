local httpc = require("lib.http")
local ui = require("lib.ui")
local M = {}

local function draw(cfg)
  ui.title("Public dashboard")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  print("")
  local data, err = httpc.request(cfg, "GET", "/v1/public/stats", nil, { anon = true })
  if not data then
    ui.bad("Core is not reachable: " .. tostring(err and err.error))
    return
  end
  local s = data.stats
  print("Members: " .. tostring(s.members))
  print("Accounts: " .. tostring(s.accounts))
  print("Deposits: " .. tostring(s.deposits))
  print("Emerald Notes out: " .. tostring(s.notes_outstanding))
  print("Credit out: " .. tostring(s.credit_outstanding))
  print("")
  ui.paint(colors.yellow, "Account types")
  for _, t in ipairs(s.account_types or s.tiers or {}) do
    if t.id ~= "business" then
      print(t.name .. ": checking " .. string.format("%.2f", t.checking_apr_bps / 100) .. "% / savings " .. string.format("%.2f", t.savings_apr_bps / 100) .. "% a year")
      print("  fee " .. ui.money(t.monthly_fee_cents) .. " / savings fee " .. ui.money(t.savings_monthly_fee_cents))
    end
  end
  if s.rates then
    print("Credit APR: " .. string.format("%.2f", (s.rates.credit_apr_bps or 0) / 100) .. "% / card fee " .. ui.money(s.rates.card_fee_cents or 0))
  end
  print("")
  print("Updated " .. tostring(s.updated_at or ""):sub(1, 19):gsub("T", " ") .. " UTC")
end

function M.run(cfg)
  while true do
    ui.onMonitor(function()
      draw(cfg)
    end)
    sleep(30)
  end
end

return M
