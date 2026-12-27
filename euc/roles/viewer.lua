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
  ui.paint(colors.yellow, "Tiers")
  for _, t in ipairs(s.tiers) do
    print(t.name .. ": savings +" .. string.format("%.2f", t.savings_bonus_bps / 100) .. "% a year")
    print("  credit " .. ui.money(t.credit_limit_cents) .. " / APR " .. string.format("%.2f", t.credit_apr_bps / 100) .. "%")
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
