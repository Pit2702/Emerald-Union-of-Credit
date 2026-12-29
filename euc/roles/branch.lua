local httpc = require("lib.http")
local ui = require("lib.ui")
local sync = require("lib.sync")
local M = {}

local ROTATE = 10
local PAGES = {}

local function pct(bps)
  return string.format("%.2f%%", (tonumber(bps) or 0) / 100)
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

local function pageBills(cfg, stats, board, health, pageNo)
  ui.title("Emerald bills and totals")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local warn = healthLine(cfg, health)
  if warn then ui.bad(warn) end
  local w = ui.size()
  local s = stats.stats
  local r = (s and s.rates) or {}
  local parts = {}
  for _, cents in ipairs(r.note_denominations_cents or {}) do
    parts[#parts + 1] = ui.money(cents)
  end
  ui.paint(colors.yellow, "Emerald bills")
  if #parts == 0 then
    print("No bill values.")
  else
    print(table.concat(parts, " / "))
  end
  print("")
  print(pairLine("Members", tostring(s.members), w))
  print(pairLine("Deposits", tostring(s.deposits), w))
  print(pairLine("Credit out", tostring(s.credit_outstanding), w))
  local business = nil
  for _, t in ipairs(s.account_types or s.tiers or {}) do
    if t.id == "business" then
      business = t
    end
  end
  if business then
    print(pairLine("Business fee", ui.money(business.monthly_fee_cents or 0) .. " a month", w))
  end
  footer(stats, pageNo)
end

local function pageTypes(cfg, stats, board, health, pageNo)
  ui.title("Account types")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local warn = healthLine(cfg, health)
  if warn then ui.bad(warn) end
  local s = stats.stats
  print("checking / savings a year")
  for _, t in ipairs(s.account_types or s.tiers or {}) do
    if t.id ~= "business" then
      print(tostring(t.name) .. " " .. pct(t.checking_apr_bps) .. "/" .. pct(t.savings_apr_bps))
      print("  fees " .. ui.money(t.monthly_fee_cents or 0) .. " / savings " .. ui.money(t.savings_monthly_fee_cents or 0))
    end
  end
  footer(stats, pageNo)
end

local function pageNews(cfg, stats, board, health, pageNo)
  ui.title("News")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local warn = healthLine(cfg, health)
  if warn then ui.bad(warn) end
  local w, h = ui.size()
  local b = board or {}
  ui.paint(colors.yellow, "Notice of the day")
  local text = tostring(b.notice_of_day or "")
  local lines = {}
  if text ~= "" then
    lines = ui.wrap(text, w)
  end
  if #lines == 0 then
    lines = { "No notice today." }
  end
  local maxRows = math.max(1, h - 7)
  for i = 1, math.min(#lines, maxRows) do
    print(lines[i])
  end
  print("")
  local savings = (stats.stats and stats.stats.rates and stats.stats.rates.savings_apr_bps) or b.savings_apr_bps or 0
  print("Freedom Savings: " .. pct(savings) .. " a year")
  if b.next_interest_at then
    print("Next interest: " .. tostring(b.next_interest_at):sub(1, 16):gsub("T", " ") .. " UTC")
  end
  footer(stats, pageNo)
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

PAGES = {
  pageRates,
  pageBills,
  pageTypes,
  pageNews,
  pageLeaders,
}

function M.run(cfg)
  local state = { cursor = 0, suspended = false }
  local active = 1
  while true do
    if state.suspended then
      ui.onMonitor(function()
        ui.title("Branch board")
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
          ui.title("Branch board")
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
