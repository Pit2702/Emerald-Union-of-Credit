local M = {}

local rawPrint = print
local rawWrite = write

local state = { active = false, title = "", lines = {}, color = nil }
local lastView = nil

local SPIN = { "|", "/", "-", "\\" }
local spin = { active = false, text = "", frame = 1 }

local TEXT_PAGES = {
  { "qwertyuiop", "asdfghjkl", "zxcvbnm" },
  { "QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM" },
  { "1234567890", "-_.@#$%&*+", "!?/:;=,()" },
}
local PAGE_LABELS = { "ABC", "123", "abc" }

local function colorOn()
  return term.isColor ~= nil and term.isColor()
end

local function getSize()
  local ok, w, h = pcall(term.getSize)
  if not ok or type(w) ~= "number" or type(h) ~= "number" then
    return 51, 19
  end
  if w < 1 then w = 1 end
  if h < 1 then h = 1 end
  return math.floor(w), math.floor(h)
end

local function resetColors()
  if colorOn() then
    term.setBackgroundColor(colors.black)
    term.setTextColor(colors.white)
  end
end

local function clearScreen()
  resetColors()
  term.clear()
  term.setCursorPos(1, 1)
end

local function put(y, text, fg, bg)
  local w, h = getSize()
  if y < 1 or y > h then return end
  local t = tostring(text or "")
  if #t > w then t = t:sub(1, w) end
  if #t < w then t = t .. string.rep(" ", w - #t) end
  term.setCursorPos(1, y)
  if colorOn() then
    term.setBackgroundColor(bg or colors.black)
    term.setTextColor(fg or colors.white)
  end
  term.write(t)
  resetColors()
end

local function putCell(x, y, text, width, fg, bg)
  local w, h = getSize()
  if y < 1 or y > h or width < 1 then return end
  if x < 1 then x = 1 end
  if x + width - 1 > w then width = w - x + 1 end
  if width < 1 then return end
  local t = tostring(text or "")
  if #t > width then t = t:sub(1, width) end
  local left = math.floor((width - #t) / 2)
  t = string.rep(" ", left) .. t .. string.rep(" ", width - left - #t)
  term.setCursorPos(x, y)
  if colorOn() then
    term.setBackgroundColor(bg or colors.black)
    term.setTextColor(fg or colors.white)
  end
  term.write(t)
  resetColors()
end

function M.pull()
  while true do
    local ev = { os.pullEventRaw() }
    if ev[1] ~= "terminate" then
      return unpack(ev)
    end
  end
end

function M.sleep(seconds)
  local timer = os.startTimer(tonumber(seconds) or 0)
  while true do
    local ev, a = M.pull()
    if ev == "timer" and a == timer then return end
  end
end

sleep = M.sleep

local function say(text, color)
  state.lines[#state.lines + 1] = { text = tostring(text or ""), color = color }
end

_G.print = function(...)
  if not state.active then
    rawPrint(...)
    return
  end
  local n = select("#", ...)
  local parts = {}
  for i = 1, n do
    parts[i] = tostring(select(i, ...))
  end
  say(table.concat(parts, " "), state.color)
end

_G.write = function(s)
  if not state.active then
    rawWrite(s)
    return
  end
  local text = tostring(s or "")
  if #state.lines == 0 then
    say("", state.color)
  end
  local last = state.lines[#state.lines]
  last.text = last.text .. text
end

function M.clear()
  state.active = false
  state.title = ""
  state.lines = {}
  state.color = nil
  clearScreen()
end

local function screenMode(w, h)
  if w >= 10 and h >= 4 then return "full", 2 end
  if w >= 6 and h >= 3 then return "compact", 1 end
  return "micro", 0
end

local function findHit(hits, x, y)
  for _, h in ipairs(hits) do
    if x >= h.x1 and x <= h.x2 and y >= h.y1 and y <= h.y2 then
      return h
    end
  end
  return nil
end

local render

function M.paint(color, text)
  if not state.active then
    if colorOn() then term.setTextColor(color or colors.white) end
    rawPrint(tostring(text or ""))
    resetColors()
    return
  end
  say(text, color)
end

function M.good(text)
  M.paint(colors.lime, text)
end

function M.bad(text)
  M.paint(colors.red, text)
end

function M.line(text)
  if state.active then
    say(text)
  else
    rawPrint(text)
  end
end

function M.title(text)
  state.active = true
  state.title = tostring(text or "")
  state.lines = {}
  state.color = nil
  render({ kind = "page", scroll = 0 })
end

local function drawContent(view, w, y, rows, hits)
  local lines = state.lines
  local total = #lines
  if rows <= 0 then return end
  local overflow = total > rows
  local showRows = rows
  if overflow and rows >= 2 then showRows = rows - 1 end
  local maxOff = math.max(0, total - showRows)
  local off = view.scroll or 0
  if off > maxOff then off = maxOff end
  if off < 0 then off = 0 end
  view.scroll = off
  for i = 1, showRows do
    local line = lines[off + i]
    if line then
      put(y + i - 1, line.text, line.color or colors.white, colors.black)
    else
      put(y + i - 1, "", colors.white, colors.black)
    end
  end
  if overflow then
    if rows >= 2 then
      local hint = " Tap for more (" .. tostring(off + 1) .. "-" .. tostring(off + showRows) .. "/" .. tostring(total) .. ") "
      put(y + rows - 1, hint, colors.yellow, colors.black)
      hits[#hits + 1] = { x1 = 1, y1 = y, x2 = w, y2 = y + rows - 1, kind = "scroll", page = showRows }
    else
      put(y + rows - 1, "", colors.white, colors.black)
      hits[#hits + 1] = { x1 = 1, y1 = y, x2 = w, y2 = y + rows - 1, kind = "scroll", page = 1 }
    end
  end
end

local function drawButton(row, b, focused, blink, w)
  local fg, bg = colors.white, colors.green
  if b.style == "danger" then
    fg, bg = colors.white, colors.red
  elseif b.style == "ghost" then
    fg, bg = colors.black, colors.lightGray
  elseif b.style == "gold" then
    fg, bg = colors.black, colors.yellow
  elseif b.style == "primary" then
    fg, bg = colors.white, colors.green
  end
  if focused and b.style ~= "ghost" then
    fg, bg = colors.black, colors.lime
  end
  local marker = " "
  if focused then marker = blink and ">" or " " end
  put(row, marker .. tostring(b.label), fg, bg)
end

local function drawKeys(hits, row, keys, w)
  local n = #keys
  for i = 1, n do
    local k = keys[i]
    local x1 = math.floor((i - 1) * w / n) + 1
    local x2 = math.floor(i * w / n)
    local fg, bg = colors.white, colors.gray
    if k.style == "primary" then
      fg, bg = colors.white, colors.green
    elseif k.style == "ghost" then
      fg, bg = colors.black, colors.lightGray
    end
    putCell(x1, row, k.label, math.max(1, x2 - x1 + 1), fg, bg)
    hits[#hits + 1] = { x1 = x1, y1 = row, x2 = math.max(x1, x2), y2 = row, kind = "key", action = k.action, char = k.char }
  end
end

local function renderInput(view, hits, mode, y, w, h)
  local input = view.input
  local avail = h - y + 1
  local fieldRows = avail >= 5 and 2 or 1
  local prompt = tostring(input.prompt or "")
  local shown = input.masked and string.rep("*", #input.value) or input.value
  local cursor = view.blink and "_" or " "
  if fieldRows == 2 then
    put(y, prompt, colors.yellow, colors.black)
    local line = shown .. cursor
    if #line > w then line = line:sub(#line - w + 1) end
    put(y + 1, line, colors.white, colors.green)
    hits[#hits + 1] = { x1 = 1, y1 = y, x2 = w, y2 = y + 1, kind = "key", action = "ok" }
  else
    local line = prompt .. ": " .. shown .. cursor
    if #line > w then line = line:sub(#line - w + 1) end
    put(y, line, colors.white, colors.green)
    hits[#hits + 1] = { x1 = 1, y1 = y, x2 = w, y2 = y, kind = "key", action = "ok" }
  end
  local top = y + fieldRows
  if top > h then return hits end
  if input.mode == "text" then
    local page = input.page or 1
    drawKeys(hits, h, {
      { label = PAGE_LABELS[page], action = "layout" },
      { label = "Del", action = "del" },
      { label = "Space", action = "space" },
      { label = "Cancel", action = "cancel" },
      { label = "OK", action = "ok", style = "primary" },
    }, w)
    local rows = TEXT_PAGES[page] or TEXT_PAGES[1]
    for i = 1, #rows do
      local row = top + i - 1
      if row >= h then break end
      local chars = {}
      for c in rows[i]:gmatch(".") do
        chars[#chars + 1] = { label = c, action = "char", char = c }
      end
      drawKeys(hits, row, chars, w)
    end
  else
    drawKeys(hits, h, {
      { label = "Cancel", action = "cancel" },
      { label = "OK", action = "ok", style = "primary" },
    }, w)
    local rows
    if input.mode == "number" then
      rows = { { "1", "2", "3" }, { "4", "5", "6" }, { "7", "8", "9" }, { ".", "0", "del" } }
    else
      rows = { { "1", "2", "3" }, { "4", "5", "6" }, { "7", "8", "9" }, { "del", "0", "" } }
    end
    for i = 1, #rows do
      local row = top + i - 1
      if row >= h then break end
      local keys = {}
      for _, c in ipairs(rows[i]) do
        if c == "" then
          keys[#keys + 1] = { label = " ", action = "none" }
        elseif c == "del" then
          keys[#keys + 1] = { label = "Del", action = "del" }
        else
          keys[#keys + 1] = { label = c, action = "char", char = c }
        end
      end
      drawKeys(hits, row, keys, w)
    end
  end
  return hits
end

render = function(view)
  lastView = view
  local w, h = getSize()
  local mode = screenMode(w, h)
  local hits = {}
  clearScreen()
  if mode == "micro" then
    local ch = tostring(view.microChar or ".")
    if #ch > 1 then ch = ch:sub(1, 1) end
    if ch == "" then ch = " " end
    term.setCursorPos(1, 1)
    if colorOn() then
      term.setBackgroundColor(view.microBg or colors.green)
      term.setTextColor(view.microFg or colors.white)
    end
    term.write(ch)
    resetColors()
    hits[1] = { x1 = 1, y1 = 1, x2 = 1, y2 = 1, kind = "micro" }
    return hits
  end
  local y = 1
  if mode == "full" then
    put(1, " EUC ONLINE BANKING", colors.white, colors.green)
    put(2, " " .. (state.title or ""), colors.black, colors.lightGray)
    y = 3
  else
    put(1, " " .. (state.title or ""), colors.white, colors.green)
    y = 2
  end
  if view.kind == "input" then
    return renderInput(view, hits, mode, y, w, h)
  end
  local avail = h - y + 1
  if avail <= 0 then return hits end
  local buttons = view.buttons or {}
  local nB = math.min(#buttons, avail)
  drawContent(view, w, y, avail - nB, hits)
  local by = h - nB + 1
  for i = 1, nB do
    local b = buttons[i]
    local row = by + i - 1
    drawButton(row, b, view.focus == i, view.blink, w)
    hits[#hits + 1] = { x1 = 1, y1 = row, x2 = w, y2 = row, kind = "button", value = b.action, index = i }
  end
  return hits
end

local function flash(view)
  if not view or view.kind == "micro" then return end
  local old = view.blink
  view.blink = false
  render(view)
  M.sleep(0.07)
  view.blink = old
end

function M.spinStart(text)
  if not state.active then return end
  spin.active = true
  spin.text = tostring(text or "Loading...")
  spin.frame = 1
  local w, h = getSize()
  put(h, " " .. SPIN[spin.frame] .. " " .. spin.text, colors.yellow, colors.black)
end

function M.spinTick()
  if not spin.active then return end
  spin.frame = spin.frame % #SPIN + 1
  local w, h = getSize()
  put(h, " " .. SPIN[spin.frame] .. " " .. spin.text, colors.yellow, colors.black)
end

function M.spinStop()
  if not spin.active then return end
  spin.active = false
  if lastView then render(lastView) end
end

local function scrollView(view, hit)
  local rows = hit.page or 1
  local total = #state.lines
  local maxOff = math.max(0, total - rows)
  local off = (view.scroll or 0) + rows
  if off > maxOff then off = 0 end
  view.scroll = off
end

local function appendChar(value, ch, input)
  if #value >= (input.max or 48) then return value end
  if ch == "\n" or ch == "\r" then return value end
  if input.mode == "digits" and not ch:match("^%d$") then return value end
  if input.mode == "number" and not ch:match("^[%d%.]$") then return value end
  return value .. ch
end

local function microMenu(items, opts)
  local focus = 1
  local tick = 1
  local timer = os.startTimer(1.2)
  local blinkTimer = os.startTimer(0.4)
  while true do
    local view = {
      kind = "micro",
      microChar = tostring(focus % 10),
      microBg = (tick % 2 == 0) and colors.green or colors.yellow,
      microFg = colors.black,
    }
    render(view)
    local ev, a = M.pull()
    if ev == "timer" and a == timer then
      focus = focus % #items + 1
      timer = os.startTimer(1.2)
    elseif ev == "timer" and a == blinkTimer then
      tick = tick + 1
      blinkTimer = os.startTimer(0.4)
    elseif ev == "touch" or ev == "mouse_click" or ev == "monitor_touch" then
      return focus
    elseif ev == "char" and a and a:match("^%d$") then
      local n = tonumber(a)
      if items[n] then return n end
    elseif ev == "key" and (a == 28 or a == 156 or a == 57) then
      return focus
    end
  end
end

function M.menu(items, opts)
  opts = opts or {}
  if type(items) ~= "table" or #items == 0 then return nil end
  local w, h = getSize()
  local mode = screenMode(w, h)
  if mode == "micro" then
    return microMenu(items, opts)
  end
  local page = 1
  local blink = true
  local view = { kind = "page", scroll = 0, focus = 1, blink = true, buttons = {} }
  while true do
    local w2, h2 = getSize()
    local mode2, hdr = screenMode(w2, h2)
    if mode2 == "micro" then
      return microMenu(items, opts)
    end
    local avail = h2 - hdr
    local cap = math.max(1, avail)
    local overflow = #items > cap
    local perPage = overflow and math.max(1, cap - 1) or cap
    local pages = math.max(1, math.ceil(#items / perPage))
    if page > pages then page = 1 end
    local buttons = {}
    local base = (page - 1) * perPage
    for i = 1, perPage do
      local idx = base + i
      local it = items[idx]
      if it then
        local label, style
        if type(it) == "table" then
          label = tostring(it.label or it[1] or idx)
          style = it.style
        else
          label = tostring(it)
        end
        if idx <= 9 and w2 >= 18 then label = idx .. ". " .. label end
        buttons[#buttons + 1] = { label = label, action = idx, style = style }
      end
    end
    if overflow then
      buttons[#buttons + 1] = { label = "More...", action = "more", style = "ghost" }
    end
    view.buttons = buttons
    view.focus = 1
    view.blink = blink
    local hits = render(view)
    local timer = os.startTimer(0.5)
    while true do
      local ev, a, b, c = M.pull()
      if ev == "timer" and a == timer then
        blink = not blink
        view.blink = blink
        hits = render(view)
        timer = os.startTimer(0.5)
      elseif ev == "term_resize" or ev == "monitor_resize" then
        break
      elseif ev == "touch" or ev == "mouse_click" or ev == "monitor_touch" then
        local x, y
        if ev == "touch" then
          x, y = a, b
        elseif ev == "mouse_click" then
          x, y = b, c
        else
          x, y = b, c
        end
        local hit = findHit(hits, x, y)
        if hit and hit.kind == "button" then
          local action = hit.value
          if action == "more" then
            flash(view)
            page = (page % pages) + 1
            break
          elseif type(action) == "number" then
            flash(view)
            return action
          end
        elseif hit and hit.kind == "scroll" then
          scrollView(view, hit)
          hits = render(view)
        end
      elseif ev == "mouse_scroll" then
        local dir = a
        if dir then
          view.scroll = math.max(0, (view.scroll or 0) + (dir > 0 and 1 or -1))
          hits = render(view)
        end
      elseif ev == "char" and a and a:match("^%d$") then
        local idx = tonumber(a)
        if items[idx] then return idx end
      elseif ev == "key" and (a == 28 or a == 156 or a == 57) then
        local first = buttons[1]
        if first and type(first.action) == "number" then return first.action end
      end
    end
  end
end

function M.pause(text)
  if text then say(text) end
  M.menu({ { label = "Continue" } })
end

function M.confirm(prompt, yes, no)
  if prompt then say(prompt) end
  local choice = M.menu({ { label = yes or "Yes" }, { label = no or "No", style = "ghost" } })
  return choice == 1
end

local function microInput(input)
  local blink = true
  local timer = os.startTimer(0.4)
  while true do
    local shown = input.value
    if input.masked then shown = string.rep("*", #input.value) end
    if #shown > 1 then shown = shown:sub(-1) end
    if shown == "" then shown = blink and "_" or " " end
    render({ kind = "micro", microChar = shown, microBg = blink and colors.green or colors.teal, microFg = colors.white })
    local ev, a = M.pull()
    if ev == "timer" and a == timer then
      blink = not blink
      timer = os.startTimer(0.4)
    elseif ev == "touch" or ev == "mouse_click" or ev == "monitor_touch" then
      if input.value ~= "" or input.optional then return input.value end
    elseif ev == "char" and a then
      input.value = appendChar(input.value, a, input)
    elseif ev == "paste" and a then
      for ch in tostring(a):gmatch(".") do
        input.value = appendChar(input.value, ch, input)
      end
    elseif ev == "key" and (a == 14 or a == 211) then
      input.value = input.value:sub(1, -2)
    elseif ev == "key" and (a == 28 or a == 156) then
      if input.value ~= "" or input.optional then return input.value end
    end
  end
end

function M.ask(prompt, opts)
  opts = opts or {}
  local mode = opts.mode
  if not mode then
    local p = tostring(prompt or ""):lower()
    if opts.secret then
      if opts.digits or p:find("pin", 1, true) or p:find("code", 1, true) then
        mode = "digits"
      else
        mode = "secret"
      end
    elseif opts.number or p:find("amount", 1, true) or p:find("$", 1, true) then
      mode = "number"
    else
      mode = "text"
    end
  end
  local input = {
    prompt = tostring(prompt or ""),
    value = tostring(opts.value or ""),
    mode = mode,
    masked = opts.masked or mode == "secret" or (opts.secret and mode == "digits"),
    max = opts.max or 48,
    optional = opts.optional == true,
    page = 1,
  }
  local w, h = getSize()
  local m = screenMode(w, h)
  if m == "micro" then
    return microInput(input)
  end
  local blink = true
  local view = { kind = "input", input = input, blink = true }
  while true do
    local w2, h2 = getSize()
    local mode2 = screenMode(w2, h2)
    if mode2 == "micro" then
      return microInput(input)
    end
    view.input = input
    view.blink = blink
    local hits = render(view)
    local timer = os.startTimer(0.4)
    local again = false
    while not again do
      local ev, a, b, c = M.pull()
      if ev == "timer" and a == timer then
        blink = not blink
        view.blink = blink
        hits = render(view)
        timer = os.startTimer(0.4)
      elseif ev == "term_resize" or ev == "monitor_resize" then
        again = true
      elseif ev == "touch" or ev == "mouse_click" or ev == "monitor_touch" then
        local x, y
        if ev == "touch" then
          x, y = a, b
        elseif ev == "mouse_click" then
          x, y = b, c
        else
          x, y = b, c
        end
        local hit = findHit(hits, x, y)
        if hit and hit.kind == "key" and hit.action ~= "none" then
          local act = hit.action
          if act == "char" then
            input.value = appendChar(input.value, hit.char, input)
          elseif act == "del" then
            input.value = input.value:sub(1, -2)
          elseif act == "space" then
            input.value = appendChar(input.value, " ", input)
          elseif act == "layout" and input.mode == "text" then
            input.page = ((input.page or 1) % 3) + 1
          elseif act == "ok" then
            if input.value ~= "" or input.optional then return input.value end
          elseif act == "cancel" then
            return nil
          end
          if input.value ~= nil then
            blink = true
            view.blink = true
            hits = render(view)
            timer = os.startTimer(0.4)
          end
        end
      elseif ev == "char" and a then
        input.value = appendChar(input.value, a, input)
        hits = render(view)
      elseif ev == "paste" and a then
        for ch in tostring(a):gmatch(".") do
          input.value = appendChar(input.value, ch, input)
        end
        hits = render(view)
      elseif ev == "key" and (a == 14 or a == 211) then
        input.value = input.value:sub(1, -2)
        hits = render(view)
      elseif ev == "key" and (a == 28 or a == 156) then
        if input.value ~= "" or input.optional then return input.value end
      end
    end
  end
end

function M.secret(prompt, opts)
  opts = opts or {}
  opts.secret = true
  return M.ask(prompt, opts)
end

function M.present(seconds, opts)
  opts = opts or {}
  local w, h = getSize()
  local mode = screenMode(w, h)
  local view
  if mode == "micro" then
    view = { kind = "micro", microChar = ".", microBg = colors.green, microFg = colors.white }
  else
    view = { kind = "page", scroll = 0, focus = 0, blink = true, buttons = {} }
  end
  local hits = render(view)
  local timer = seconds and os.startTimer(seconds)
  local blinkTimer = os.startTimer(0.5)
  local blink = true
  while true do
    local ev, a = M.pull()
    if timer and ev == "timer" and a == timer then return false end
    if ev == "timer" and a == blinkTimer then
      blink = not blink
      view.blink = blink
      if mode == "micro" then
        view.microBg = blink and colors.green or colors.yellow
      end
      hits = render(view)
      blinkTimer = os.startTimer(0.5)
    elseif ev == "term_resize" or ev == "monitor_resize" then
      hits = render(view)
    elseif ev == "touch" or ev == "mouse_click" or ev == "monitor_touch" then
      return true
    elseif ev == "char" or (ev == "key" and (a == 28 or a == 156 or a == 57)) then
      return true
    end
  end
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

function M.accountPick(accounts, opts)
  opts = opts or {}
  local items = {}
  for _, a in ipairs(accounts) do
    local kind = a.kind == "savings" and "Savings" or "Checking"
    items[#items + 1] = { label = kind .. " " .. a.id .. " " .. tostring(a.balance), value = a }
  end
  items[#items + 1] = { label = "Back", style = "ghost" }
  local n = M.menu(items)
  local it = items[n]
  if it and it.value then
    return it.value
  end
  return nil
end

local function wrapPaperLine(text, width)
  text = tostring(text or ""):gsub("\r", "")
  if text == "" then
    return { "" }
  end
  local out = {}
  while #text > width do
    local cut = width
    local head = text:sub(1, width)
    local space = head:match("^.*()%s")
    if space and space > 1 then
      cut = space - 1
    end
    local part = text:sub(1, cut):gsub("%s+$", "")
    out[#out + 1] = part
    text = text:sub(cut + 1):gsub("^%s+", "")
  end
  if text ~= "" or #out == 0 then
    out[#out + 1] = text
  end
  return out
end

function M.printPaper(title, lines)
  local printer = peripheral.find("printer")
  if not printer then
    return false
  end
  local ok, done = pcall(function()
    local width, height = 25, 21
    if printer.getPageSize then
      local okSize, w, h = pcall(printer.getPageSize)
      if okSize and tonumber(w) and tonumber(h) and tonumber(w) > 0 and tonumber(h) > 0 then
        width = math.floor(tonumber(w))
        height = math.floor(tonumber(h))
      end
    end
    local rows = {}
    for _, line in ipairs(lines or {}) do
      local wrapped = wrapPaperLine(line, width)
      for _, part in ipairs(wrapped) do
        rows[#rows + 1] = part
      end
    end
    if #rows == 0 then
      rows = { "" }
    end
    local totalPages = math.ceil(#rows / height)
    for page = 1, totalPages do
      if printer.newPage() == false then
        return false
      end
      local pageTitle = tostring(title or "EUC")
      if totalPages > 1 then
        pageTitle = pageTitle .. " (" .. tostring(page) .. "/" .. tostring(totalPages) .. ")"
      end
      pcall(printer.setPageTitle, pageTitle)
      local from = (page - 1) * height + 1
      local to = math.min(#rows, page * height)
      for i = from, to do
        local text = rows[i]
        if text ~= "" then
          printer.setCursorPos(1, i - from + 1)
          printer.write(text)
        end
      end
      if printer.endPage() == false then
        return false
      end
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

local fittedMonitor = nil
local fittedScale = nil

local function fitMonitor(monitor)
  if fittedMonitor == monitor and fittedScale then
    pcall(monitor.setTextScale, fittedScale)
    return fittedScale
  end
  local chosen = 0.5
  for scale = 0.5, 5, 0.5 do
    local ok = pcall(monitor.setTextScale, scale)
    if ok then
      local okSize, w, h = pcall(monitor.getSize)
      if okSize and type(w) == "number" and type(h) == "number" and w >= 30 and h >= 12 then
        chosen = scale
      end
    end
  end
  pcall(monitor.setTextScale, chosen)
  fittedMonitor = monitor
  fittedScale = chosen
  return chosen
end

function M.onMonitor(fn)
  local monitor = peripheral.find("monitor")
  local previous = nil
  if term.current then
    local okCur, cur = pcall(term.current)
    if okCur then previous = cur end
  end
  if monitor then
    fitMonitor(monitor)
    pcall(function()
      if monitor.setBackgroundColor then monitor.setBackgroundColor(colors.black) end
      if monitor.setTextColor then monitor.setTextColor(colors.white) end
    end)
    local okRedirect = pcall(term.redirect, monitor)
    if not okRedirect then monitor = nil end
  end
  local ok, err = pcall(fn)
  if monitor then
    if previous then
      pcall(term.redirect, previous)
    else
      local okNative, native = pcall(term.native)
      if okNative and native then pcall(term.redirect, native) end
    end
  end
  if not ok then
    error(err, 0)
  end
end

function M.size()
  return getSize()
end

function M.wrap(text, width)
  width = math.max(8, math.floor(tonumber(width) or 40))
  local out = {}
  local raw = tostring(text or "")
  for para in (raw .. "\n"):gmatch("([^\n]*)\n") do
    if para == "" then
      out[#out + 1] = ""
    else
      local line = ""
      for word in para:gmatch("%S+") do
        if line == "" then
          line = word
        elseif #line + 1 + #word <= width then
          line = line .. " " .. word
        else
          out[#out + 1] = line
          line = word
        end
      end
      out[#out + 1] = line
    end
  end
  return out
end

return M
