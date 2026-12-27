package.path = "/.euc/?.lua;" .. package.path
local D = require("lib.defaults")
local store = require("lib.store")
local ui = require("lib.ui")

local cfg = store.load()
if not cfg then
  ui.clear()
  ui.bad("EUC is not set up on this computer.")
  print("Run the EUC installer to choose a role and pair it.")
  return
end

local okRole, role = pcall(require, "roles." .. cfg.role)
if not okRole then
  ui.clear()
  ui.bad("The " .. tostring(cfg.role) .. " role is missing. Run the EUC installer update.")
  return
end

while true do
  local ok, err = pcall(role.run, cfg)
  if not ok then
    ui.clear()
    ui.bad("EUC stopped: " .. tostring(err))
  end
  print("Restarting in 10 seconds. Press Ctrl+T to stop.")
  sleep(10)
end
