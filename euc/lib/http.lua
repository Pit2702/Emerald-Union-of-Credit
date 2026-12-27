local M = {}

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
  local ok, res, err = pcall(http.request, {
    url = url,
    method = method,
    headers = headers,
    body = payload,
    timeout = 15,
  })
  if not ok then
    return nil, { code = "http", error = "The bank is not reachable. Check the connection." }
  end
  if not res then
    return nil, { code = "timeout", error = tostring(err or "No reply from the bank.") }
  end
  local text = res.readAll()
  res.close()
  local decoded, data = pcall(textutils.unserializeJSON, text or "")
  if not decoded or type(data) ~= "table" then
    return nil, { code = "bad_reply", error = "The bank sent a reply that could not be read." }
  end
  if data.ok == false then
    return nil, { code = data.code or "error", error = data.error or "The request failed." }
  end
  return data
end

return M
