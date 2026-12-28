local BASE = "https://raw.githubusercontent.com/Pit2702/Emerald-Union-of-Credit/"
local args = { ... }

local ROLES = {
  { id = "atm", label = "ATM", note = "Member touchscreen. Debit disk sign-in, cash withdrawals in Emerald bills, credit advances, transfers, cheques, PIN change and bill redemption. Needs a disk drive and a printer for bills and cheques. Staff approve the pairing code." },
  { id = "carddesk", label = "Card Desk", note = "Writes card keys on member floppy disks in one step and replaces lost cards. Needs a disk drive. Staff approve the pairing code." },
  { id = "mint", label = "Cheque desk", note = "Writes cheques and card disks for members and answers HelpDesk tickets. Needs a staff pairing code. Printer optional." },
  { id = "pos", label = "Pocket POS", note = "Card payments for a corporation business account on a pocket computer. Reads the card disk. Pairing code approved in your member account under Settings, where you pick the corporation." },
  { id = "vending", label = "Vending machine", note = "Touch machine that sells items by card payment into a corporation business account. Best on a 2 by 3 monitor. A disk drive lets buyers use a card disk; card number entry works without one. Pairing code approved in your member account under Settings, where you pick the corporation." },
  { id = "viewer", label = "Public dashboard", note = "Read-only economy board with charts, leaders and the notice of the day. Works on a monitor. Staff approve the pairing code." },
  { id = "branch", label = "Branch board", note = "Big monitor board for a bank branch. Rotates rates, account types, news and leaders. Staff approve the pairing code." },
}

local CONFIG = "/.euc/config.json"
local PAIR_KIND = { atm = "atm", carddesk = "carddesk", mint = "mint", pos = "pocket", vending = "vending", viewer = "viewer", branch = "branch" }

local function paint(color, text)
  if term.isColor() then term.setTextColor(color) end
  print(text)
  if term.isColor() then term.setTextColor(colors.white) end
end
local function ok(t) paint(colors.lime, "  + " .. t) end
local function bad(t) paint(colors.red, "  ! " .. t) end
local function info(t) paint(colors.lightGray, "  " .. t) end
local function head(t) print(""); paint(colors.yellow, t) end

local function ask(prompt, default)
  write(prompt .. (default and (" [" .. default .. "]") or "") .. ": ")
  local s = read()
  if s == nil or s == "" then return default end
  return s
end

local function decode(text)
  if not text or text == "" then return nil end
  local fine, data = pcall(textutils.unserializeJSON, text)
  if fine and type(data) == "table" then return data end
  return nil
end

local function fetchBlocking(url, body, headers)
  headers = headers or {}
  if not headers["Content-Type"] then headers["Content-Type"] = "application/json" end
  headers["Accept"] = "application/json"
  local fine, sent, err = pcall(http.request, url, body, headers)
  if not fine then return nil, tostring(sent) end
  if not sent then return nil, tostring(err or "request failed") end
  local timer = os.startTimer(20)
  while true do
    local event, a, b = os.pullEvent()
    if event == "http_success" and a == url then
      local handle = b
      local text = ""
      if handle then
        text = handle.readAll() or ""
        handle.close()
      end
      return text
    elseif event == "http_error" and a == url then
      return nil, tostring(b or "request failed")
    elseif event == "timer" and a == timer then
      return nil, "timeout"
    end
  end
end

local function fetch(url)
  local body, err = fetchBlocking(url, nil, nil)
  if not body then return nil, err end
  if #body == 0 then return nil, "empty reply" end
  return body
end

local function getJson(url)
  local body, err = fetch(url)
  if not body then return nil, err end
  local data = decode(body)
  if not data then return nil, "bad reply" end
  return data
end

local function postJson(url, payload)
  local body, err = fetchBlocking(url, textutils.serializeJSON(payload), { ["Content-Type"] = "application/json" })
  if not body then return nil, err end
  if #body == 0 then return nil, "empty reply" end
  local data = decode(body)
  if not data then return nil, "bad reply" end
  return data
end

local function loadConfig()
  if not fs.exists(CONFIG) then return nil end
  local f = fs.open(CONFIG, "r")
  if not f then return nil end
  local text = f.readAll()
  f.close()
  return decode(text)
end

local function saveConfig(cfg)
  if not fs.exists("/.euc") then fs.makeDir("/.euc") end
  local f = fs.open(CONFIG, "w")
  f.write(textutils.serializeJSON(cfg))
  f.close()
end

local function mkdirs(filePath)
  local parts = {}
  for part in filePath:gmatch("[^/]+") do table.insert(parts, part) end
  table.remove(parts)
  local acc = ""
  for _, part in ipairs(parts) do
    acc = acc .. "/" .. part
    if not fs.exists(acc) then fs.makeDir(acc) end
  end
end

term.setBackgroundColor(colors.black)
term.clear()
term.setCursorPos(1, 1)
paint(colors.yellow, "Emerald Union of Credit installer")
paint(colors.lightGray, string.rep("-", 34))

if not http then
  bad("The HTTP API is off. Set http.enabled = true in the CC:Tweaked config and restart the world.")
  return
end

local wantRole, ref = nil, "main"
local updating = false
for _, a in ipairs(args) do
  if a == "update" then
    updating = true
  else
    local known = false
    for _, r in ipairs(ROLES) do
      if r.id == a then known = true; wantRole = a end
    end
    if not known then ref = a end
  end
end

local existing = loadConfig()
if updating and not existing then
  bad("There is no EUC setup on this computer to update.")
  return
end

local roleId = wantRole or (existing and existing.role)
if not roleId then
  head("Pick a role for this computer")
  for i, r in ipairs(ROLES) do
    print(i .. ". " .. r.label)
    info(r.note)
  end
  local n = tonumber(ask("Role number") or "")
  if not n or not ROLES[n] then bad("Pick a role number."); return end
  roleId = ROLES[n].id
end

local roleInfo = nil
for _, r in ipairs(ROLES) do
  if r.id == roleId then roleInfo = r end
end
if not roleInfo then bad("Unknown role: " .. tostring(roleId)); return end

local baseUrl = existing and existing.baseUrl or nil
info("Use the address of your EUC Core, for example https://bank.example.com or http://server-ip:3000.")
local asked = ask("EUC Core address", baseUrl or "https://bank.example.com")
if not asked then return end
baseUrl = asked:gsub("/+$", "")

head("Checking the Core at " .. baseUrl)
local health, herr = getJson(baseUrl .. "/health")
if not health or health.ok ~= true then
  bad("No EUC Core at that address: " .. tostring(herr or "not an EUC Core"))
  info("Check the address and that this computer can use HTTP.")
  return
end
ok("Core is up: " .. tostring(health.name or "EUC Core") .. ", version " .. tostring(health.version or "?"))

local compName = ask("Computer name (shown in the staff page)", existing and existing.name or os.getComputerLabel() or roleInfo.label)
if type(compName) == "table" or not compName or compName == "" then compName = os.getComputerLabel() or roleInfo.label end
local location = ask("Location label (for example ATM at spawn)", existing and existing.location or roleInfo.label)
if type(location) == "table" then location = "" end

head("Reading the file list (" .. ref .. ")")
local mtext, merr = fetch(BASE .. ref .. "/manifest.lua")
if not mtext then
  bad("Could not download the manifest: " .. tostring(merr))
  info("Check the internet connection and that raw.githubusercontent.com is allowed.")
  return
end
local mfn = load(mtext, "manifest", "t", {})
local manifest = mfn and mfn()
if type(manifest) ~= "table" or type(manifest.files) ~= "table" then
  bad("The manifest is damaged.")
  return
end
ok("Version " .. tostring(manifest.version) .. ", " .. #manifest.files .. " files")
if updating and existing.version == manifest.version then
  info("This computer already has version " .. tostring(existing.version) .. ". Files are checked again.")
end

head("Installing " .. roleInfo.label)
local wrote = 0
for _, entry in ipairs(manifest.files) do
  local allowed = entry.all == true
  if not allowed and type(entry.roles) == "table" then
    for _, r in ipairs(entry.roles) do
      if r == roleId then allowed = true end
    end
  end
  if allowed then
    local dest = entry.dest
    if dest == "/startup.lua" and fs.exists(dest) and not updating then
      info("Kept your existing /startup.lua. Add shell.run(\"/.euc/boot.lua\") to start EUC on boot.")
    else
      local body, ferr = fetch(BASE .. ref .. "/" .. entry.path)
      if not body then bad("Download failed: " .. entry.path .. " (" .. tostring(ferr) .. ")"); return end
      mkdirs(dest)
      local f = fs.open(dest, "w")
      if not f then bad("Cannot write " .. dest); return end
      f.write(body)
      f.close()
      wrote = wrote + 1
    end
  end
end
ok("Wrote " .. wrote .. " files to /.euc")

local cfg = existing or {}
cfg.role = roleId
cfg.baseUrl = baseUrl
cfg.version = manifest.version
cfg.name = tostring(compName or ""):sub(1, 60)
cfg.location = tostring(location or ""):sub(1, 60)

local pairKind = PAIR_KIND[roleInfo.id]
if pairKind then
  if cfg.deviceKey and existing and existing.role == roleId and updating then
    ok("Kept the existing pairing for this computer.")
  else
    head("Pairing this computer")
    local started, serr = postJson(baseUrl .. "/v1/pair/start", { kind = pairKind, label = cfg.name or os.getComputerLabel() or roleId })
    if not started or started.ok == false then
      bad("Could not start pairing: " .. tostring((started and started.error) or serr))
      return
    end
    print("")
    paint(colors.yellow, "  Pairing code: " .. started.code)
    print("")
    if roleId == "pos" or roleId == "vending" then
      info("In your member account (/app), open Settings, find 'Pair a pocket POS or vending machine', pick the corporation business account and enter this code.")
    else
      info("In the web staff console (/staff), find 'Approve a bank computer' and enter this code.")
    end
    info("Waiting for approval. The code expires in 10 minutes.")
    local claimed = nil
    for _ = 1, 120 do
      local res, cerr = postJson(baseUrl .. "/v1/pair/claim", { device_id = started.device_id, claim_token = started.claim_token })
      if res and res.ok == true and res.status == "active" then
        claimed = res
        break
      end
      if res and res.ok == false and res.code == "code_expired" then
        bad("The pairing code expired. Run the installer again.")
        return
      end
      if not res and cerr and cerr ~= "bad reply" then
        bad("Pairing check failed: " .. tostring(cerr))
        return
      end
      sleep(5)
    end
    if not claimed then
      bad("No approval in 10 minutes. Run the installer again.")
      return
    end
    cfg.deviceKey = claimed.device_key
    cfg.deviceId = claimed.device_id
    ok("Pairing approved. This computer is now a trusted EUC device.")
  end
else
  cfg.deviceKey = nil
  cfg.deviceId = nil
end

saveConfig(cfg)
ok("Saved /.euc/config.json for role " .. roleId)

head("Done")
info("Reboot this computer, or run:  /.euc/boot.lua")
info("To update later, run:  /.euc/install.lua update  or ask staff to click Update now in /staff.")
paint(colors.lime, "Emerald Union of Credit is ready.")
