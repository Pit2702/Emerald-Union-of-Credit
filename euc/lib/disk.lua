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

function M.setLabel(text)
  text = tostring(text or ""):gsub("^%s+", ""):gsub("%s+$", "")
  if text == "" then
    return false
  end
  text = text:sub(1, 64)
  local drive = peripheral.find("drive")
  if disk and disk.setLabel then
    local driveName = nil
    if peripheral.getNames then
      local okNames, names = pcall(peripheral.getNames)
      if okNames and type(names) == "table" then
        for _, name in ipairs(names) do
          local okType, ty = pcall(peripheral.getType, name)
          if okType and ty == "drive" then
            driveName = name
            break
          end
        end
      end
    end
    if driveName then
      if pcall(disk.setLabel, driveName, text) then
        return true
      end
    end
  end
  if drive and drive.setDiskLabel then
    if pcall(drive.setDiskLabel, text) then
      return true
    end
  end
  if disk and disk.setLabel then
    if pcall(disk.setLabel, "disk", text) then
      return true
    end
  end
  return false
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
