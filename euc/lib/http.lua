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

function M.request(cfg, method, path, body, opts)
  opts = opts or {}
  local url = tostring(cfg.baseUrl):gsub("/+$", "") .. path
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
  local payload = nil
  if body ~= nil then
    payload = textutils.serializeJSON(body)
  end
  local timeout = tonumber(opts.timeout or 20) or 20
  local fine, sent, err = pcall(http.request, url, payload, headers, method or "GET")
  if not fine then
    return nil, { code = "http", error = "The bank is not reachable. Check the connection." }
  end
  if not sent then
    return nil, { code = "timeout", error = tostring(err or "No reply from the bank.") }
  end
  local timer = os.startTimer(timeout)
  while true do
    local event, a, b = os.pullEvent()
    if event == "http_success" and a == url then
      local handle = b
      local text = ""
      if handle then
        text = handle.readAll() or ""
        handle.close()
      end
      return parseReply(text)
    elseif event == "http_error" and a == url then
      return nil, { code = "http", error = tostring(b or "No reply from the bank.") }
    elseif event == "timer" and a == timer then
      return nil, { code = "timeout", error = "No reply from the bank." }
    end
  end
end

return M
