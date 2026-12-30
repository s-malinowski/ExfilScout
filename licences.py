"""Collects the licence texts of everything the installer contains into LICENCES.txt. Run after changing dependencies."""
import collections, json, pathlib, subprocess

def texts(folder):
    return [f.read_text("utf8", "replace").strip() for f in sorted(folder.iterdir()) if f.is_file() and f.name.upper().startswith(("LICENSE", "LICENCE", "COPYING", "NOTICE", "UNLICENSE"))]

def run(*args):
    return subprocess.run(args, cwd="src-tauri", capture_output=True, text=True, encoding="utf8", check=True).stdout

used = {tuple(line.split()[:2]) for line in run("cargo", "tree", "-e", "normal", "--prefix", "none").splitlines() if line}
found, bare = collections.defaultdict(list), []
def add(name, licence, folder):
    got = texts(folder)
    for t in got: found[t].append(name)
    if not got: bare.append(f"{name}: {licence}")

for p in json.loads(run("cargo", "metadata", "--format-version", "1"))["packages"]:
    if p["source"] and (p["name"], "v" + p["version"]) in used:
        add(f"{p['name']} {p['version']}", p["license"], pathlib.Path(p["manifest_path"]).parent)
for path, p in json.loads(pathlib.Path("package-lock.json").read_text("utf8"))["packages"].items():
    if path and not p.get("dev") and not p.get("optional"):
        add(f"{path.split('node_modules/')[-1]} {p['version']}", p.get("license"), pathlib.Path(path))

out = ["Licences of the libraries in ExfilScout", "", "The MPL-2.0 libraries are used unchanged; their source is on https://crates.io under the names below.", ""]
if bare: out += ["Libraries that ship no licence text of their own:", *sorted(bare), ""]
for text, names in sorted(found.items(), key=lambda x: sorted(x[1])[0].lower()):
    out += ["=" * 80, ", ".join(sorted(set(names))), "=" * 80, text, ""]
pathlib.Path("LICENCES.txt").write_text("\n".join(out), "utf8", newline="\n")
print(len(used), "crates,", len(found), "texts, without a text:", len(bare))
