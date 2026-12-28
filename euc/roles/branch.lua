local httpc = require("lib.http")
local ui = require("lib.ui")
local sync = require("lib.sync")
local M = {}

local function money(cents)
  return ui.money(cents)
end

local function footer(cfg, board, health, page)
  print("")
  if board and board.core_version and cfg.version and board.core_version ~= cfg.version then
    ui.bad("Core version " .. tostring(board.core_version) .. " / this computer has " .. tostring(cfg.version) .. ". Run installer update.")
  end
  local stamp = board and tostring(board.generated_at or "") or ""
  print("Updated " .. stamp:sub(1, 19):gsub("T", " ") .. " UTC / page " .. tostring(page))
end

local function pageRates(cfg)
  ui.title("Rates and fees")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local data, err = httpc.request(cfg, "GET", "/v1/public/stats", nil, { anon = true })
  if not data then
    ui.bad("Core is not reachable: " .. tostring(err and err.error))
    return nil
  end
  local s = data.stats
  local r = s.rates or {}
  print("")
  print("Freedom Checking APR: " .. string.format("%.2f", (r.checking_apr_bps or 0) / 100) .. "% a year")
  print("Freedom Savings APR:  " .. string.format("%.2f", (r.savings_apr_bps or 0) / 100) .. "% a year")
  print("Credit APR:           " .. string.format("%.2f", (r.credit_apr_bps or 0) / 100) .. "% a year")
  print("Card fee:             " .. money(r.card_fee_cents or 0))
  print("Cash advance fee:     " .. string.format("%.2f", (r.cash_advance_fee_bps or 0) / 100) .. "% (min " .. money(r.cash_advance_min_fee_cents or 0) .. ")")
  print("Credit late fee:      " .. money(r.credit_late_fee_cents or 0))
  print("Credit Plus fee:      " .. money(r.credit_plus_fee_cents or 0) .. " a month")
  print("")
  ui.paint(colors.yellow, "Emerald Notes")
  local parts = {}
  for _, cents in ipairs(r.note_denominations_cents or {}) do
    table.insert(parts, money(cents))
  end
  print(table.concat(parts, " / "))
  print("")
  print("Members: " .. tostring(s.members) .. " / Deposits: " .. tostring(s.deposits))
  return data
end

local function pageTypes(cfg)
  ui.title("Account types")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local data, err = httpc.request(cfg, "GET", "/v1/public/stats", nil, { anon = true })
  if not data then
    ui.bad("Core is not reachable: " .. tostring(err and err.error))
    return nil
  end
  local s = data.stats
  print("")
  for _, t in ipairs(s.account_types or s.tiers or {}) do
    if t.id ~= "business" then
      print(t.name)
      print("  checking " .. string.format("%.2f", t.checking_apr_bps / 100) .. "% / savings " .. string.format("%.2f", t.savings_apr_bps / 100) .. "% a year")
      print("  monthly fee " .. money(t.monthly_fee_cents) .. " / savings fee " .. money(t.savings_monthly_fee_cents))
    end
  end
  return data
end

local function pageNews(cfg)
  ui.title("News and leaders")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local board, err = httpc.request(cfg, "GET", "/v1/public/board", nil, { anon = true })
  if not board then
    ui.bad("Core is not reachable: " .. tostring(err and err.error))
    return nil
  end
  print("")
  if board.notice_of_day and board.notice_of_day ~= "" then
    ui.paint(colors.yellow, "Notice of the day")
    print(board.notice_of_day)
  else
    print("No notice today.")
  end
  print("")
  print("Savings rate: " .. string.format("%.2f", (board.savings_apr_bps or 0) / 100) .. "% a year")
  print("Next interest payout: " .. tostring(board.next_interest_at or ""):sub(1, 16):gsub("T", " ") .. " UTC")
  print("")
  ui.paint(colors.yellow, "Leaders")
  local leaders = board.leaderboard or {}
  if #leaders == 0 then
    print("No corporations on the public board yet.")
  end
  for i, row in ipairs(leaders) do
    print(i .. ". " .. row.name .. " - " .. row.balance)
  end
  return board
end

local function drawPage(cfg, pageIndex)
  if pageIndex == 1 then
    return pageRates(cfg)
  elseif pageIndex == 2 then
    return pageTypes(cfg)
  end
  return pageNews(cfg)
end

function M.run(cfg)
  local state = { cursor = 0 }
  local page = 1
  while true do
    local board = nil
    local health = nil
    ui.onMonitor(function()
      board = drawPage(cfg, page)
      health = httpc.request(cfg, "GET", "/health", nil, { anon = true })
      if health and health.version and cfg.version and health.version ~= cfg.version then
        ui.bad("Core version " .. tostring(health.version) .. " / this computer has " .. tostring(cfg.version) .. ". Run installer update.")
      end
      if board then
        footer(cfg, board, health, page)
      end
    end)
    local res = sync.sync(cfg, state)
    if res and res.notice_of_day and res.notice_of_day ~= "" and cfg.deviceKey then
      page = 3
    end
    local shown = sync.show(res)
    if shown and cfg.deviceKey then
      sleep(4)
    end
    page = page + 1
    if page > 3 then
      page = 1
    end
    sleep(15)
  end
end

return M
