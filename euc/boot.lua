package.path = "/.euc/?.lua;" .. package.path
local D = require("lib.defaults")
local store = require("lib.store")
local ui = require("lib.ui")

local function backToScreen()
  local okNative, native = pcall(term.native)
  if okNative and native then
    pcall(term.redirect, native)
  end
end

while true do
  local cfg = store.load()
  if not cfg then
    backToScreen()
    ui.clear()
    ui.bad("EUC is not set up on this computer.")
    print("Run the EUC installer to choose a role and pair it.")
    sleep(10)
  else
    local okRole, role = pcall(require, "roles." .. cfg.role)
    if not okRole then
      backToScreen()
      ui.clear()
      ui.bad("The " .. tostring(cfg.role) .. " role is missing. Run the EUC installer update.")
      sleep(10)
    else
      local ok, err = pcall(role.run, cfg)
      if not ok then
        backToScreen()
        ui.clear()
        ui.bad("EUC stopped: " .. tostring(err))
      end
      print("Restarting in 10 seconds.")
      sleep(10)
    end
  end
end
