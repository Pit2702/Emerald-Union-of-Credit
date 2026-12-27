local M = {}

function M.paint(color, text)
  if color == nil then
    color = colors.white
  end
  if term.isColor() then
    term.setTextColor(color)
  end
  print(text)
  if term.isColor() then
    term.setTextColor(colors.white)
  end
end

function M.clear()
  term.setBackgroundColor(colors.black)
  term.setTextColor(colors.white)
  term.clear()
  term.setCursorPos(1, 1)
end

local function bar(text, bg, fg)
  bg = bg or colors.black
  fg = fg or colors.white
  local w = term.getSize()
  local line = (" " .. text):sub(1, w)
  term.setBackgroundColor(bg)
  term.setTextColor(fg)
  write(line .. string.rep(" ", math.max(0, w - #line)))
  print()
  term.setBackgroundColor(colors.black)
  term.setTextColor(colors.white)
end

function M.title(text)
  M.clear()
  if term.isColor() then
    bar("EUC ONLINE BANKING", colors.green, colors.white)
    bar(text, colors.lightGray, colors.black)
    print()
  else
    print("EUC ONLINE BANKING / " .. text)
    M.paint(colors.lightGray, string.rep("-", math.min(40, #text + 6)))
  end
end

function M.line(text)
  print(text)
end

function M.good(text)
  M.paint(colors.lime, text)
end

function M.bad(text)
  M.paint(colors.red, text)
end

function M.ask(prompt)
  write(prompt .. ": ")
  local s = read()
  if s == nil then
    return nil
  end
  return s
end

function M.secret(prompt)
  write(prompt .. ": ")
  local s = read("*")
  print()
  if s == nil then
    return nil
  end
  return s
end

function M.pause()
  write("Press Enter to go back")
  read()
end

function M.menu(items)
  for i, item in ipairs(items) do
    print(i .. ". " .. item)
  end
  write("Pick a number: ")
  local n = tonumber(read() or "")
  if n and items[n] then
    return n
  end
  return nil
end

function M.money(cents)
  cents = math.floor(tonumber(cents) or 0)
  local negative = cents < 0
  local abs = math.abs(cents)
  local whole = tostring(math.floor(abs / 100))
  local out = ""
  while #whole > 3 do
    out = "," .. whole:sub(-3) .. out
    whole = whole:sub(1, -4)
  end
  local text = whole .. out .. "." .. string.format("%02d", abs % 100)
  if negative then
    return "-$" .. text
  end
  return "$" .. text
end

function M.dollars(text)
  if not text then
    return nil
  end
  local clean = tostring(text):gsub("[%$,%s]", "")
  local whole, frac = clean:match("^(%d+)%.?(%d*)$")
  if not whole or #frac > 2 then
    return nil
  end
  frac = (frac .. "00"):sub(1, 2)
  local cents = tonumber(whole) * 100 + tonumber(frac)
  if cents <= 0 then
    return nil
  end
  return cents
end

function M.key()
  return "cc-" .. tostring(math.floor(os.epoch("utc"))) .. "-" .. tostring(math.random(100000, 999999))
end

function M.accountPick(accounts)
  for i, a in ipairs(accounts) do
    local kind = a.kind == "savings" and "Savings" or "Checking"
    print(i .. ". " .. kind .. " / " .. a.id .. " / " .. a.balance)
  end
  write("Account number: ")
  local n = tonumber(read() or "")
  if n and accounts[n] then
    return accounts[n]
  end
  return nil
end

function M.printPaper(title, lines)
  local printer = peripheral.find("printer")
  if not printer then
    return false
  end
  local ok, done = pcall(function()
    if printer.newPage() == false then
      return false
    end
    printer.setPageTitle(title)
    printer.write(table.concat(lines, "\n") .. "\n")
    if printer.endPage() == false then
      return false
    end
    return true
  end)
  return ok and done == true
end

function M.printerReady()
  local printer = peripheral.find("printer")
  if not printer then
    return false, "The printer is missing."
  end
  if printer.getPaperLevel then
    local ok, level = pcall(printer.getPaperLevel)
    if ok and tonumber(level) == 0 then
      return false, "The printer is out of paper."
    end
  end
  return true
end

function M.onMonitor(fn)
  local monitor = peripheral.find("monitor")
  if monitor then
    monitor.setTextScale(0.5)
    term.redirect(monitor)
  end
  local ok, err = pcall(fn)
  if monitor then
    term.restore()
  end
  if not ok then
    error(err, 0)
  end
end

return M
