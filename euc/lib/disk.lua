local M = {}

M.PATH = "disk/euc.card"

function M.read()
  if not fs.exists(M.PATH) then
    return nil
  end
  local f = fs.open(M.PATH, "r")
  if not f then
    return nil
  end
  local text = f.readAll()
  f.close()
  local ok, data = pcall(textutils.unserializeJSON, text or "")
  if ok and type(data) == "table" and data.euc == 1 and type(data.key) == "string" then
    return data
  end
  return nil
end

function M.write(card, key)
  if not fs.exists("disk") then
    fs.makeDir("disk")
  end
  local data = {
    euc = 1,
    id = card.id,
    key = key,
    kind = card.kind,
    last4 = card.last4,
    label = card.label or "",
  }
  local f = fs.open(M.PATH, "w")
  if not f then
    return false, "Could not write the disk. Check that it is in the drive and not locked."
  end
  f.write(textutils.serializeJSON(data))
  f.close()
  return true
end

return M
