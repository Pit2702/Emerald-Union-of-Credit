local ui = require("lib.ui")
local M = {}

local function parseReply(text)
  local decoded, data = pcall(textutils.unserializeJSON, text or "")
  if not decoded or type(data) ~= "table" then
    return nil, { code = "bad_reply", error = "The bank sent a reply that could not be read." }
  end
  if data.ok == false then
    return nil, { code = data.code or "error", error = data.error or "The request failed." }
  end
  return data
end

local function readHandle(handle)
  local text = ""
  if handle then
    local ok, body = pcall(handle.readAll)
    if ok and body then
      text = body
    end
    pcall(handle.close)
  end
  return text
end

function M.request(cfg, method, path, body, opts)
  opts = opts or {}
  local base = tostring(cfg.baseUrl or ""):gsub("%s+", "")
  local url = base:gsub("/+$", "") .. path
  local headers = {
    ["Content-Type"] = "application/json",
    ["Accept"] = "application/json",
  }
  local key = opts.key
  if key == nil and not opts.anon then
    key = cfg.deviceKey
  end
  if key then
    headers["Authorization"] = "Bearer " .. key
  end
  if cfg.deviceKey and opts.device ~= false then
    headers["X-EUC-Device"] = cfg.deviceKey
  end
  local payload = nil
  if body ~= nil then
    payload = textutils.serializeJSON(body)
  end
  local timeout = tonumber(opts.timeout or 20) or 20
  local options = {
    url = url,
    body = payload,
    headers = headers,
    method = method or "GET",
    timeout = timeout,
  }
  local fine, sent, err = pcall(http.request, options)
  if not fine then
    local ok2, sent2, err2 = pcall(http.request, url, payload, headers)
    if ok2 then
      sent, err = sent2, err2
    else
      return nil, { code = "http", error = "The bank is not reachable: " .. tostring(sent or err) }
    end
  end
  if sent == false then
    return nil, { code = "http", error = tostring(err or "The bank is not reachable. Check the connection.") }
  end
  if not sent then
    return nil, { code = "http", error = "The bank is not reachable. Check the connection." }
  end
  local timer = os.startTimer(timeout)
  local spinTimer = os.startTimer(0.15)
  local shown = true
  pcall(ui.spinStart, "Contacting the bank...")
  while true do
    local event, a, b, c = ui.pull()
    if event == "http_success" and a == url then
      if shown then pcall(ui.spinStop) end
      return parseReply(readHandle(b))
    elseif (event == "http_failure" or event == "http_error") and a == url then
      if shown then pcall(ui.spinStop) end
      if c then
        local text = readHandle(c)
        if text ~= "" then
          local data, derr = parseReply(text)
          if data then return data end
          if derr then return nil, derr end
        end
      end
      return nil, { code = "http", error = tostring(b or "No reply from the bank.") }
    elseif event == "timer" and a == timer then
      if shown then pcall(ui.spinStop) end
      return nil, { code = "timeout", error = "No reply from the bank." }
    elseif event == "timer" and a == spinTimer then
      if shown then pcall(ui.spinTick) end
      spinTimer = os.startTimer(0.15)
    end
  end
end

function M.logout(cfg, token)
  if not token then
    return false
  end
  local base = tostring(cfg.baseUrl or ""):gsub("%s+", ""):gsub("/+$", "")
  local url = base .. "/v1/auth/logout"
  local headers = {
    ["Content-Type"] = "application/json",
    ["Accept"] = "application/json",
    ["Authorization"] = "Bearer " .. tostring(token),
  }
  if cfg.deviceKey then
    headers["X-EUC-Device"] = cfg.deviceKey
  end
  local payload = textutils.serializeJSON({})
  local ok = pcall(http.request, { url = url, method = "POST", headers = headers, body = payload, timeout = 5 })
  if not ok then
    ok = pcall(http.request, url, payload, headers)
  end
  return ok == true
end

return M
