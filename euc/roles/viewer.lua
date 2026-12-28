local httpc = require("lib.http")
local ui = require("lib.ui")
local sync = require("lib.sync")
local M = {}

local function bar(value, maxValue, width)
  if maxValue <= 0 then
    return ""
  end
  local n = math.floor((value / maxValue) * width + 0.5)
  if n < 0 then n = 0 end
  if n > width then n = width end
  return string.rep("#", n)
end

local function healthLine(cfg, health)
  if not health then
    return "Core health check failed."
  end
  if health.version and cfg.version and health.version ~= cfg.version then
    return "Core version " .. tostring(health.version) .. " / this computer has " .. tostring(cfg.version) .. ". Run installer update."
  end
  return nil
end

local function pageOverview(cfg, stats, board, health)
  ui.title("Public dashboard")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local warn = healthLine(cfg, health)
  if warn then ui.bad(warn) end
  local s = stats.stats
  print("Members: " .. tostring(s.members))
  print("Accounts: " .. tostring(s.accounts))
  print("Deposits: " .. tostring(s.deposits))
  print("Emerald bills out: " .. tostring(s.notes_outstanding))
  print("Credit out: " .. tostring(s.credit_outstanding))
  if board and board.notice_of_day and board.notice_of_day ~= "" then
    print("")
    ui.paint(colors.yellow, "Notice of the day")
    print(board.notice_of_day)
  end
  print("")
  print("Updated " .. tostring(s.updated_at or ""):sub(1, 19):gsub("T", " ") .. " UTC")
  print("Tap or press any key for the next page.")
end

local function pageCharts(cfg, stats, board, health)
  ui.title("Deposits and credit")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local warn = healthLine(cfg, health)
  if warn then ui.bad(warn) end
  local charts = (board and board.charts) or {}
  if #charts == 0 then
    print("No chart data yet.")
  end
  local maxValue = 0
  for _, m in ipairs(charts) do
    if m.deposits_cents > maxValue then maxValue = m.deposits_cents end
    if m.credit_cents > maxValue then maxValue = m.credit_cents end
  end
  for _, m in ipairs(charts) do
    ui.paint(colors.yellow, tostring(m.label))
    print("D " .. bar(m.deposits_cents, maxValue, 12) .. " " .. ui.money(m.deposits_cents))
    print("C " .. bar(m.credit_cents, maxValue, 12) .. " " .. ui.money(m.credit_cents))
  end
  print("Tap or press any key for the next page.")
end

local function pageLeaders(cfg, stats, board, health)
  ui.title("Leaders")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local warn = healthLine(cfg, health)
  if warn then ui.bad(warn) end
  local leaders = (board and board.leaderboard) or {}
  if #leaders == 0 then
    print("No corporations on the public board yet.")
  end
  for i, row in ipairs(leaders) do
    print(i .. ". " .. row.name .. " - " .. row.balance)
  end
  print("")
  print("Tap or press any key for the next page.")
end

local function pageRates(cfg, stats, board, health)
  ui.title("Rates and account types")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local warn = healthLine(cfg, health)
  if warn then ui.bad(warn) end
  local b = board or {}
  print("Savings rate: " .. string.format("%.2f", (b.savings_apr_bps or 0) / 100) .. "% a year")
  print("Next interest payout: " .. tostring(b.next_interest_at or ""):sub(1, 16):gsub("T", " ") .. " UTC")
  print("")
  ui.paint(colors.yellow, "Account types")
  local types = stats.stats.account_types or stats.stats.tiers or {}
  for _, t in ipairs(types) do
    if t.id ~= "business" then
      print(t.name .. ": check " .. string.format("%.2f", t.checking_apr_bps / 100) .. "% / save " .. string.format("%.2f", t.savings_apr_bps / 100) .. "% a year")
      print("  fee " .. ui.money(t.monthly_fee_cents) .. " / savings fee " .. ui.money(t.savings_monthly_fee_cents))
    end
  end
  if stats.stats.rates then
    print("Credit APR: " .. string.format("%.2f", (stats.stats.rates.credit_apr_bps or 0) / 100) .. "% / card fee " .. ui.money(stats.stats.rates.card_fee_cents or 0))
  end
  print("Tap or press any key for the next page.")
end

local function pageError(text)
  ui.title("Public dashboard")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  ui.bad("Core is not reachable: " .. tostring(text))
  print("Trying again...")
end

local DRAW = { pageOverview, pageCharts, pageLeaders, pageRates }

function M.run(cfg)
  local state = { cursor = 0, suspended = false }
  local page = 1
  while true do
    if state.suspended then
      ui.onMonitor(function()
        ui.title("Public dashboard")
        ui.paint(colors.yellow, "Emerald Union of Credit")
        ui.bad("This board is suspended by bank staff.")
        print("It shows data again when staff turn it back on.")
        ui.present(8)
      end)
      local gate = sync.sync(cfg, state)
      if gate and not gate.suspended then
        state.suspended = false
      end
    else
      local stats, err = httpc.request(cfg, "GET", "/v1/public/stats", nil, { anon = true })
      if not stats then
        ui.onMonitor(function()
          pageError(err and err.error)
          ui.present(6)
        end)
      else
        local board = httpc.request(cfg, "GET", "/v1/public/board", nil, { anon = true })
        local health = httpc.request(cfg, "GET", "/health", nil, { anon = true })
        for i = 0, #DRAW - 1 do
          local n = ((page - 1 + i) % #DRAW) + 1
          local touched = false
          ui.onMonitor(function()
            DRAW[n](cfg, stats, board, health)
            touched = ui.present(10)
          end)
          if touched then
            page = n % #DRAW + 1
            break
          end
          page = n % #DRAW + 1
        end
      end
      local res = sync.sync(cfg, state)
      if res then
        state.suspended = Boolean(res.suspended)
        local shown = false
        if res.notice_of_day and res.notice_of_day ~= "" and res.notice_of_day ~= sync.lastNotice then
          shown = true
        end
        for _, ev in ipairs(res.events or {}) do
          if ev.kind == "staff_message" or ev.kind == "notice" or ev.kind == "ticket_new" or ev.kind == "ticket_priority" or ev.kind == "ticket_reply" then
            shown = true
          end
        end
        if shown then
          ui.onMonitor(function()
            ui.title("Message from the bank")
            sync.show(res)
            print("Tap or press any key to continue.")
            ui.present(8)
          end)
        end
      end
    end
  end
end

return M
