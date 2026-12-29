local httpc = require("lib.http")
local ui = require("lib.ui")
local sync = require("lib.sync")
local M = {}

local ROTATE = 8
local PAGES = {}

local function pct(bps)
  return string.format("%.2f%%", (tonumber(bps) or 0) / 100)
end

local function bar(value, maxValue, width)
  if maxValue <= 0 then
    return ""
  end
  local n = math.floor((value / maxValue) * width + 0.5)
  if n < 0 then n = 0 end
  if n > width then n = width end
  return string.rep("#", n)
end

local function pairLine(left, right, width)
  left = tostring(left or "")
  right = tostring(right or "")
  local gap = width - #left - #right
  if gap < 1 then
    return left .. " " .. right
  end
  return left .. string.rep(" ", gap) .. right
end

local function footer(stats, pageNo)
  local stamp = stats and tostring(stats.stats.updated_at or "") or ""
  print(stamp:sub(1, 16):gsub("T", " ") .. " UTC | " .. tostring(pageNo) .. "/" .. tostring(#PAGES))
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

local function pageOverview(cfg, stats, board, health, pageNo)
  ui.title("Public dashboard")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local w = ui.size()
  local s = stats.stats
  local warn = healthLine(cfg, health)
  if warn then ui.bad(warn) end
  print(pairLine("Members", tostring(s.members), w))
  print(pairLine("Accounts", tostring(s.accounts), w))
  print(pairLine("Deposits", tostring(s.deposits), w))
  print(pairLine("Emerald bills out", tostring(s.notes_outstanding), w))
  print(pairLine("Credit out", tostring(s.credit_outstanding), w))
  footer(stats, pageNo)
end

local function chartPage(part)
  return function(cfg, stats, board, health, pageNo)
    ui.title("Deposits and credit")
    ui.paint(colors.yellow, "Emerald Union of Credit")
    local warn = healthLine(cfg, health)
    if warn then ui.bad(warn) end
    local w = ui.size()
    local charts = (board and board.charts) or {}
    if #charts == 0 then
      print("No chart data yet.")
    else
      local half = math.ceil(#charts / 2)
      local from, to
      if part == 1 then
        from, to = 1, half
      else
        from, to = half + 1, #charts
      end
      if from > #charts then
        print("No more chart data.")
      else
        local maxValue = 0
        for _, m in ipairs(charts) do
          local d = tonumber(m.deposits_cents) or 0
          local c = tonumber(m.credit_cents) or 0
          if d > maxValue then maxValue = d end
          if c > maxValue then maxValue = c end
        end
        local bw = math.max(6, math.min(18, w - 20))
        for i = from, to do
          local m = charts[i]
          local d = tonumber(m.deposits_cents) or 0
          local c = tonumber(m.credit_cents) or 0
          print(tostring(m.label) .. " deposits " .. bar(d, maxValue, bw) .. " " .. ui.money(d))
          print("  credit   " .. bar(c, maxValue, bw) .. " " .. ui.money(c))
        end
      end
    end
    footer(stats, pageNo)
  end
end

local function pageLeaders(cfg, stats, board, health, pageNo)
  ui.title("Leaders")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local warn = healthLine(cfg, health)
  if warn then ui.bad(warn) end
  local w, h = ui.size()
  local leaders = (board and board.leaderboard) or {}
  if #leaders == 0 then
    print("No corporations on the public board yet.")
  end
  local maxRows = math.max(1, h - 5)
  for i, row in ipairs(leaders) do
    if i > maxRows then break end
    print(pairLine(tostring(i) .. ". " .. tostring(row.name), tostring(row.balance), w))
  end
  footer(stats, pageNo)
end

local function pageRates(cfg, stats, board, health, pageNo)
  ui.title("Rates and fees")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local warn = healthLine(cfg, health)
  if warn then ui.bad(warn) end
  local r = (stats.stats and stats.stats.rates) or {}
  print("Checking rate: " .. pct(r.checking_apr_bps) .. " a year")
  print("Savings rate: " .. pct(r.savings_apr_bps) .. " a year")
  print("Credit APR: " .. pct(r.credit_apr_bps) .. " a year")
  print("Card fee: " .. ui.money(r.card_fee_cents or 0))
  print("Cash advance " .. pct(r.cash_advance_fee_bps) .. " min " .. ui.money(r.cash_advance_min_fee_cents or 0))
  print("Late fee: " .. ui.money(r.credit_late_fee_cents or 0))
  print("Credit Card Plus: " .. ui.money(r.credit_plus_fee_cents or 0) .. " a month")
  print("Transfer fee: " .. pct(r.transfer_fee_bps))
  footer(stats, pageNo)
end

local function pageAccounts(cfg, stats, board, health, pageNo)
  ui.title("Account types")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local warn = healthLine(cfg, health)
  if warn then ui.bad(warn) end
  local types = stats.stats.account_types or stats.stats.tiers or {}
  local business = nil
  print("checking / savings a year")
  for _, t in ipairs(types) do
    if t.id == "business" then
      business = t
    else
      print(tostring(t.name) .. " " .. pct(t.checking_apr_bps) .. "/" .. pct(t.savings_apr_bps))
      print("  fees " .. ui.money(t.monthly_fee_cents or 0) .. " / savings " .. ui.money(t.savings_monthly_fee_cents or 0))
    end
  end
  if business then
    print("Business: " .. ui.money(business.monthly_fee_cents or 0) .. " a month")
  end
  footer(stats, pageNo)
end

local function pageNotice(cfg, stats, board, health, pageNo)
  ui.title("Notice of the day")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local warn = healthLine(cfg, health)
  if warn then ui.bad(warn) end
  local w, h = ui.size()
  local text = tostring((board and board.notice_of_day) or "")
  local lines = {}
  if text ~= "" then
    lines = ui.wrap(text, w)
  end
  if #lines == 0 then
    lines = { "No notice today." }
  end
  local maxRows = math.max(1, h - 4)
  for i = 1, math.min(#lines, maxRows) do
    print(lines[i])
  end
  footer(stats, pageNo)
end

PAGES = {
  pageOverview,
  chartPage(1),
  chartPage(2),
  pageLeaders,
  pageRates,
  pageAccounts,
  pageNotice,
}

function M.run(cfg)
  local state = { cursor = 0, suspended = false }
  local active = 1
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
          ui.title("Public dashboard")
          ui.paint(colors.yellow, "Emerald Union of Credit")
          ui.bad("Core is not reachable: " .. tostring(err and err.error))
          print("Trying again...")
          ui.present(6)
        end)
      else
        local board = httpc.request(cfg, "GET", "/v1/public/board", nil, { anon = true })
        local health = httpc.request(cfg, "GET", "/health", nil, { anon = true })
        for _ = 1, #PAGES do
          local n = active
          ui.onMonitor(function()
            PAGES[n](cfg, stats, board, health, n)
            ui.present(ROTATE)
          end)
          active = active % #PAGES + 1
        end
      end
      local res = sync.sync(cfg, state)
      if res then
        state.suspended = res.suspended == true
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
