local D = require("lib.defaults")
local M = {}

function M.load()
  if not fs.exists(D.CONFIG) then
    return nil
  end
  local f = fs.open(D.CONFIG, "r")
  if not f then
    return nil
  end
  local text = f.readAll()
  f.close()
  local ok, data = pcall(textutils.unserializeJSON, text)
  if ok and type(data) == "table" and data.role and data.baseUrl then
    return data
  end
  return nil
end

function M.save(cfg)
  if not fs.exists(D.DIR) then
    fs.makeDir(D.DIR)
  end
  local f = fs.open(D.CONFIG, "w")
  if not f then
    error("Cannot write " .. D.CONFIG)
  end
  f.write(textutils.serializeJSON(cfg))
  f.close()
end

return M
