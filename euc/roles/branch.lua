local httpc = require("lib.http")
local ui = require("lib.ui")
local sync = require("lib.sync")
local M = {}

local function money(cents)
  return ui.money(cents)
end

local function footer(cfg, stats, health, page)
  local warn = nil
  if not health then
    warn = "Core health check failed."
  elseif health.version and cfg.version and health.version ~= cfg.version then
    warn = "Core version " .. tostring(health.version) .. " / this computer has " .. tostring(cfg.version) .. ". Run installer update."
  end
  if warn then ui.bad(warn) end
  local stamp = stats and tostring(stats.stats.updated_at or "") or ""
  print("Updated " .. stamp:sub(1, 19):gsub("T", " ") .. " UTC / page " .. tostring(page))
  print("Tap or press any key for the next page.")
end

local function pageRates(cfg, stats, board, health, page)
  ui.title("Rates and fees")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local s = stats.stats
  local r = s.rates or {}
  print("Freedom Checking APR: " .. string.format("%.2f", (r.checking_apr_bps or 0) / 100) .. "% a year")
  print("Freedom Savings APR:  " .. string.format("%.2f", (r.savings_apr_bps or 0) / 100) .. "% a year")
  print("Credit APR:           " .. string.format("%.2f", (r.credit_apr_bps or 0) / 100) .. "% a year")
  print("Card fee:             " .. money(r.card_fee_cents or 0))
  print("Cash advance fee:     " .. string.format("%.2f", (r.cash_advance_fee_bps or 0) / 100) .. "% (min " .. money(r.cash_advance_min_fee_cents or 0) .. ")")
  print("Credit late fee:      " .. money(r.credit_late_fee_cents or 0))
  print("Credit Plus fee:      " .. money(r.credit_plus_fee_cents or 0) .. " a month")
  print("")
  ui.paint(colors.yellow, "Emerald bills")
  local parts = {}
  for _, cents in ipairs(r.note_denominations_cents or {}) do
    table.insert(parts, money(cents))
  end
  print(table.concat(parts, " / "))
  print("")
  print("Members: " .. tostring(s.members) .. " / Deposits: " .. tostring(s.deposits))
  footer(cfg, stats, health, page)
end

local function pageTypes(cfg, stats, board, health, page)
  ui.title("Account types")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local s = stats.stats
  for _, t in ipairs(s.account_types or s.tiers or {}) do
    if t.id ~= "business" then
      print(t.name)
      print("  checking " .. string.format("%.2f", t.checking_apr_bps / 100) .. "% / savings " .. string.format("%.2f", t.savings_apr_bps / 100) .. "% a year")
      print("  monthly fee " .. money(t.monthly_fee_cents) .. " / savings fee " .. money(t.savings_monthly_fee_cents))
    end
  end
  footer(cfg, stats, health, page)
end

local function pageNews(cfg, stats, board, health, page)
  ui.title("News and leaders")
  ui.paint(colors.yellow, "Emerald Union of Credit")
  local b = board or {}
  if b.notice_of_day and b.notice_of_day ~= "" then
    ui.paint(colors.yellow, "Notice of the day")
    print(b.notice_of_day)
  else
    print("No notice today.")
  end
  print("Savings rate: " .. string.format("%.2f", (b.savings_apr_bps or 0) / 100) .. "% a year")
  print("Next interest payout: " .. tostring(b.next_interest_at or ""):sub(1, 16):gsub("T", " ") .. " UTC")
  print("")
  ui.paint(colors.yellow, "Leaders")
  local leaders = b.leaderboard or {}
  if #leaders == 0 then
    print("No corporations on the public board yet.")
  end
  for i, row in ipairs(leaders) do
    print(i .. ". " .. row.name .. " - " .. row.balance)
  end
  footer(cfg, stats, health, page)
end

local DRAW = { pageRates, pageTypes, pageNews }

function M.run(cfg)
  local state = { cursor = 0, suspended = false }
  local page = 1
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
      local board = nil
      local health = nil
      if stats then
        board = httpc.request(cfg, "GET", "/v1/public/board", nil, { anon = true })
        health = httpc.request(cfg, "GET", "/health", nil, { anon = true })
      end
      for _ = 1, #DRAW do
        ui.onMonitor(function()
          if not stats then
            ui.title("Branch board")
            ui.paint(colors.yellow, "Emerald Union of Credit")
            ui.bad("Core is not reachable: " .. tostring(err and err.error))
            print("Trying again...")
          else
            DRAW[page](cfg, stats, board, health, page)
          end
          ui.present(12)
        end)
        page = page % #DRAW + 1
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
