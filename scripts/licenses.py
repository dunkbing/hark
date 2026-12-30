#!/usr/bin/env python3
"""Writes licenses.txt, the notices of the code in TinyScribe's packages: run it when
the dependencies change, after an `nsh check` or `nsh package`."""
import json, pathlib, re, subprocess

root = pathlib.Path(__file__).resolve().parent.parent
TARGETS = {
    "macos-app": ["aarch64-apple-darwin"],
    "linux-app": ["x86_64-unknown-linux-gnu"],
    "windows-app": ["x86_64-pc-windows-msvc"],
}
NAMES = re.compile(r"^(licen[cs]e|copying|notice|copyright|unlicense)", re.I)


def shipped(meta):
    """The packages that end up in the program: not those that only build it."""
    nodes = {n["id"]: n for n in meta["resolve"]["nodes"]}
    seen, todo = set(), [meta["resolve"]["root"]]
    while todo:
        at = todo.pop()
        if at in seen:
            continue
        seen.add(at)
        todo += [d["pkg"] for d in nodes[at]["deps"] if any(k["kind"] is None for k in d["dep_kinds"])]
    return seen


packages = {}
for app, targets in TARGETS.items():
    for target in targets:
        meta = json.loads(subprocess.run(
            ["cargo", "metadata", "--format-version", "1", "--filter-platform", target,
             "--manifest-path", root / ".nsh/rust" / app / "Cargo.toml"],
            check=True, stdout=subprocess.PIPE).stdout)
        ids = shipped(meta)
        packages |= {p["id"]: p for p in meta["packages"] if p["id"] in ids and p["source"]}

texts, missing = {}, []
for p in packages.values():
    at = pathlib.Path(p["manifest_path"]).parent
    files = [f for f in sorted(at.iterdir()) if f.is_file() and NAMES.match(f.name)]
    # A crate of a repository with many may leave its license at the top.
    if not files and "git/checkouts" in str(at):
        files = [f for f in sorted(at.parent.iterdir()) if f.is_file() and NAMES.match(f.name)]
    name = f"{p['name']} {p['version']}"
    for f in files:
        texts.setdefault(f.read_text(errors="replace").strip(), set()).add(name)
    if not files and not re.match("nsh-|objc2|ratex-|rust-i18n-|quickjs-jit-", p["name"]):
        missing.append(p)

out = ["TinyScribe is made with the work of others. These are its parts and their licenses.",
       "The source of each is at its address, which is where to get that of the parts under MPL-2.0.", ""]
for p in sorted(packages.values(), key=lambda p: p["name"].lower()):
    out.append(f"{p['name']} {p['version']}: {p['license'] or 'see below'}. {p['repository'] or ''}".rstrip(" ."))
out += ["Lucide icons: ISC. https://lucide.dev", ""]
for f in sorted((root / "licenses").glob("*.txt")):
    out += ["=" * 72, f.stem, "", f.read_text().strip(), ""]
for text, names in sorted(texts.items(), key=lambda t: sorted(t[1], key=str.lower)[0].lower()):
    out += ["=" * 72, ", ".join(sorted(names, key=str.lower)), "", text, ""]
(root / "licenses.txt").write_text("\n".join(out))
print(len(packages), "packages;", len(texts), "texts; no text in the package:")
for p in missing:
    print(" ", p["name"], p["version"], p["license"], p["repository"])
