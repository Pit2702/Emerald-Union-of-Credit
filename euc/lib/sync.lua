local httpc = require("lib.http")
local ui = require("lib.ui")
local M = {}

M.lastNotice = nil

local function has(name)
  return peripheral.find(name) ~= nil
end

function M.selfTest(role)
  local printer = has("printer")
  local drive = has("drive")
  local monitor = has("monitor")
  local note = ""
  local ok = true
  if role == "atm" or role == "carddesk" or role == "mint" or role == "pos" then
    if not drive then
      ok = false
      note = "No disk drive found."
    end
  end
  if role == "mint" and not printer then
    ok = false
    note = (note ~= "" and (note .. " ") or "") .. "No printer attached."
  end
  if (role == "viewer" or role == "branch") and not monitor then
    note = "No monitor attached. Using the computer screen."
  end
  if role == "atm" and not printer then
    note = "No printer attached. Receipts and cash notes cannot print."
  end
  return { ok = ok, printer = printer, drive = drive, monitor = monitor, note = note }
end

function M.sync(cfg, state)
  if not cfg.deviceKey then
    return nil
  end
  local body = { since = state.cursor or 0, location = cfg.location or "", version = cfg.version or "" }
  if not state.tested then
    body.self_test = M.selfTest(cfg.role)
    state.tested = true
  end
  local res, err = httpc.request(cfg, "POST", "/v1/device/sync", body)
  if not res then
    return nil, err
  end
  if res.rekeyed and res.device_key then
    cfg.deviceKey = res.device_key
    local ok, store = pcall(require, "lib.store")
    if ok then
      pcall(store.save, cfg)
    end
    print("Staff paired this computer again.")
  end
  state.cursor = res.cursor or state.cursor or 0
  return res
end

function M.show(res)
  if not res then
    return false
  end
  local shown = false
  if res.notice_of_day and res.notice_of_day ~= "" and res.notice_of_day ~= M.lastNotice then
    ui.paint(colors.yellow, "Notice of the day")
    print(res.notice_of_day)
    shown = true
  end
  if res.notice_of_day then
    M.lastNotice = res.notice_of_day
  end
  for _, ev in ipairs(res.events or {}) do
    if ev.kind == "staff_message" or ev.kind == "ticket_new" or ev.kind == "ticket_priority" or ev.kind == "ticket_reply" or ev.kind == "notice" then
      ui.paint(colors.yellow, tostring(ev.title or "Message"))
      print(tostring(ev.body or ""))
      shown = true
    end
  end
  return shown
end

return M
