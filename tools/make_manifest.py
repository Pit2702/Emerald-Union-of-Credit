import hashlib
import json
import os

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROLE_NAMES = ["atm", "branch", "carddesk", "mint", "pos", "vending", "viewer"]


def rel(path):
    return os.path.relpath(path, root).replace("\\", "/")


def dest_for(path):
    if path.startswith("euc/"):
        return "/." + path
    if path == "startup.lua":
        return "/startup.lua"
    if path == "install.lua":
        return "/.euc/install.lua"
    return None


def roles_for(path):
    if path.startswith("euc/roles/"):
        name = path[len("euc/roles/"):].split("/")[0].replace(".lua", "")
        return [name]
    return list(ROLE_NAMES)


def lua_value(v, indent=0):
    pad = "  " * indent
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return str(v)
    if isinstance(v, str):
        return json.dumps(v)
    if isinstance(v, list):
        if all(isinstance(x, str) for x in v):
            return "{ " + ", ".join(json.dumps(x) for x in v) + " }"
        return "{\n" + "".join(pad + "  " + lua_value(x, indent + 1) + ",\n" for x in v) + pad + "}"
    if isinstance(v, dict):
        parts = []
        for k, x in v.items():
            parts.append("%s = %s" % (k, lua_value(x, indent + 1)))
        return "{ " + ", ".join(parts) + " }"
    raise TypeError(type(v))


def main():
    version = None
    with open(os.path.join(root, "euc", "lib", "defaults.lua"), encoding="utf-8") as fh:
        for line in fh:
            if "VERSION" in line and '"' in line:
                version = line.split('"')[1]
    files = []
    for base, _, names in os.walk(os.path.join(root, "euc")):
        for n in sorted(names):
            if not n.endswith(".lua"):
                continue
            full = os.path.join(base, n)
            path = rel(full)
            data = open(full, "rb").read().replace(bytes([13, 10]), bytes([10]))
            entry = {"path": path, "dest": dest_for(path), "size": len(data), "sha": hashlib.sha256(data).hexdigest(), "roles": roles_for(path)}
            files.append(entry)
    for extra in ("startup.lua", "install.lua"):
        full = os.path.join(root, extra)
        if not os.path.exists(full):
            continue
        data = open(full, "rb").read().replace(bytes([13, 10]), bytes([10]))
        files.append({"path": extra, "dest": dest_for(extra), "size": len(data), "sha": hashlib.sha256(data).hexdigest(), "all": True})
    files.sort(key=lambda e: e["path"])
    out = ["return {", '  version = "%s",' % version, "  files = {"]
    for e in files:
        out.append("    " + lua_value(e) + ",")
    out.append("  },")
    out.append("}")
    with open(os.path.join(root, "manifest.lua"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(out) + "\n")
    print("manifest.lua: %d files, version %s" % (len(files), version))


if __name__ == "__main__":
    main()
