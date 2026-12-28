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
  if role == "vending" and not drive then
    note = "No disk drive attached. Card number entry only."
  end
  if (role == "viewer" or role == "branch" or role == "vending") and not monitor then
    note = (note ~= "" and (note .. " ") or "") .. "No monitor attached. Using the computer screen."
  end
  if role == "atm" and not printer then
    note = "No printer attached. Receipts, bills and cheques cannot print."
  end
  return { ok = ok, printer = printer, drive = drive, monitor = monitor, note = note }
end

local function applyUpdate(cfg, version)
  local okMod, updater = pcall(require, "lib.update")
  if not okMod then
    return nil, "The update tool is missing. Run the installer update."
  end
  local okRun, res, err = pcall(updater.run, cfg, version)
  if not okRun then
    return nil, tostring(res)
  end
  if not res then
    return nil, tostring(err or "Update failed.")
  end
  return res
end

function M.sync(cfg, state)
  if not cfg.deviceKey then
    return nil
  end
  local body = { since = state.cursor or 0, location = cfg.location or "", name = cfg.name or "", version = cfg.version or "" }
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
  if res.update and res.update.version then
    ui.title("Update")
    print("Installing version " .. tostring(res.update.version) .. "...")
    local newVersion, uerr = applyUpdate(cfg, res.update.version)
    if newVersion then
      ui.good("Updated to version " .. tostring(newVersion) .. ".")
      print("Restarting...")
      ui.sleep(2)
      os.reboot()
    else
      res.update_error = uerr
    end
  end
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
  if res.update_error then
    ui.bad("Update failed: " .. tostring(res.update_error))
    shown = true
  end
  return shown
end

function M.waitUnsuspended(cfg, state, title)
  ui.title(title or "EUC")
  ui.bad("This machine is suspended by bank staff.")
  print("It cannot be used until staff turn it on again.")
  ui.pause("Continue")
  while true do
    ui.sleep(3)
    local res = M.sync(cfg, state)
    if res and not res.suspended then
      return true
    end
  end
end

return M
