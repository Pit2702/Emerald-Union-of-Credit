local httpc = require("lib.http")
local ui = require("lib.ui")
local sync = require("lib.sync")
local M = {}

local function bar(value, maxValue, width)
  if maxValue <= 0 then
    return ""
  end
  local n = math.floor((value / maxValue) * width + 0.5)
  if n < 0 then
    n = 0
  end
  return string.rep("#", n)
end

local function draw(cfg, state)
  ui.title("Public dashboard")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  print("")
  local data, err = httpc.request(cfg, "GET", "/v1/public/stats", nil, { anon = true })
  if not data then
    ui.bad("Core is not reachable: " .. tostring(err and err.error))
    return
  end
  local health = httpc.request(cfg, "GET", "/health", nil, { anon = true })
  if not health then
    ui.bad("Core health check failed.")
  elseif health.version and cfg.version and health.version ~= cfg.version then
    ui.bad("Core version " .. tostring(health.version) .. " / this computer has " .. tostring(cfg.version) .. ". Run installer update.")
  end
  local board = httpc.request(cfg, "GET", "/v1/public/board", nil, { anon = true })
  local s = data.stats
  print("Members: " .. tostring(s.members))
  print("Accounts: " .. tostring(s.accounts))
  print("Deposits: " .. tostring(s.deposits))
  print("Emerald Notes out: " .. tostring(s.notes_outstanding))
  print("Credit out: " .. tostring(s.credit_outstanding))
  print("")
  if board then
    if board.notice_of_day and board.notice_of_day ~= "" then
      ui.paint(colors.yellow, "Notice of the day")
      print(board.notice_of_day)
      print("")
    end
    ui.paint(colors.yellow, "Savings and payout")
    print("Savings rate: " .. string.format("%.2f", (board.savings_apr_bps or 0) / 100) .. "% a year")
    print("Next interest payout: " .. tostring(board.next_interest_at or ""):sub(1, 16):gsub("T", " ") .. " UTC")
    print("")
    ui.paint(colors.yellow, "Deposits and credit by month")
    local charts = board.charts or {}
    local maxValue = 0
    for _, m in ipairs(charts) do
      if m.deposits_cents > maxValue then
        maxValue = m.deposits_cents
      end
      if m.credit_cents > maxValue then
        maxValue = m.credit_cents
      end
    end
    for _, m in ipairs(charts) do
      print(tostring(m.label) .. " D " .. bar(m.deposits_cents, maxValue, 12) .. " " .. ui.money(m.deposits_cents))
      print("       C " .. bar(m.credit_cents, maxValue, 12) .. " " .. ui.money(m.credit_cents))
    end
    print("")
    ui.paint(colors.yellow, "Leaders")
    local leaders = board.leaderboard or {}
    if #leaders == 0 then
      print("No corporations on the public board yet.")
    end
    for i, row in ipairs(leaders) do
      print(i .. ". " .. row.name .. " - " .. row.balance)
    end
    print("")
  end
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
  local state = { cursor = 0 }
  while true do
    ui.onMonitor(function()
      draw(cfg, state)
    end)
    local res = sync.sync(cfg, state)
    sync.show(res)
    sleep(30)
  end
end

return M
