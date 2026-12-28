local BASE = "https://raw.githubusercontent.com/Pit2702/Emerald-Union-of-Credit/"
local M = {}

local function fetch(url)
  local fine, sent, err = pcall(http.request, { url = url, method = "GET", timeout = 20 })
  if not fine then
    fine, sent, err = pcall(http.request, url)
  end
  if not fine or sent == false or not sent then
    return nil, tostring(err or sent or "no connection")
  end
  local timer = os.startTimer(20)
  while true do
    local event, a, b, c = os.pullEvent()
    if event == "http_success" and a == url then
      local text = ""
      if b then
        local ok, body = pcall(b.readAll)
        if ok and body then
          text = body
        end
        pcall(b.close)
      end
      return text
    elseif (event == "http_failure" or event == "http_error") and a == url then
      if c then
        pcall(c.close)
      end
      return nil, tostring(b or "download failed")
    elseif event == "timer" and a == timer then
      return nil, "timeout"
    end
  end
end

local function mkdirs(filePath)
  local parts = {}
  for part in filePath:gmatch("[^/]+") do
    table.insert(parts, part)
  end
  table.remove(parts)
  local acc = ""
  for _, part in ipairs(parts) do
    acc = acc .. "/" .. part
    if not fs.exists(acc) then
      fs.makeDir(acc)
    end
  end
end

function M.run(cfg, target)
  if not http then
    return nil, "HTTP is off on this computer."
  end
  local base = tostring(cfg.updateBase or BASE):gsub("/+$", "") .. "/"
  local ref = tostring(cfg.updateRef or "main")
  local mtext, merr = fetch(base .. ref .. "/manifest.lua")
  if not mtext then
    return nil, "Could not read the file list: " .. tostring(merr)
  end
  local fn = load(mtext, "manifest", "t", {})
  local manifest = fn and fn()
  if type(manifest) ~= "table" or type(manifest.files) ~= "table" then
    return nil, "The file list is damaged."
  end
  if target and manifest.version ~= target then
    return nil, "Version " .. tostring(target) .. " is not on the update server yet."
  end
  local roleId = cfg.role
  local wrote = 0
  for _, entry in ipairs(manifest.files) do
    local allowed = entry.all == true
    if not allowed and type(entry.roles) == "table" then
      for _, r in ipairs(entry.roles) do
        if r == roleId then
          allowed = true
        end
      end
    end
    if allowed then
      local body, ferr = fetch(base .. ref .. "/" .. entry.path)
      if not body then
        return nil, "Download failed: " .. tostring(entry.path) .. " (" .. tostring(ferr) .. ")"
      end
      mkdirs(entry.dest)
      local f = fs.open(entry.dest, "w")
      if not f then
        return nil, "Cannot write " .. tostring(entry.dest)
      end
      f.write(body)
      f.close()
      wrote = wrote + 1
    end
  end
  cfg.version = manifest.version
  local store = require("lib.store")
  store.save(cfg)
  return manifest.version, nil, wrote
end

return M
