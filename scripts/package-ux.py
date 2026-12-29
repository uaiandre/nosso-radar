from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import argparse

parser = argparse.ArgumentParser(description="Package source only. Does not deploy or read personal config.")
parser.add_argument("destination", type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
folders = {"src", "public", "supabase", "scripts", "tests", "docs", ".github"}
files = {"package.json", "bun.lock", "tsconfig.json", "vite.config.ts", "index.html", "README.md", ".env.example", ".gitignore"}
selected = []
for folder in sorted(folders):
    for path in sorted((root / folder).rglob("*")):
        if not path.is_file() or path.is_symlink():
            continue
        rel = path.relative_to(root)
        if "ux-screenshots" in rel.parts or "__pycache__" in rel.parts or path.name in {"browser-ux-report.json", "browser-report.json", "validation-ux-report.json"}:
            continue
        selected.append((path, rel.as_posix()))
for name in sorted(files):
    path = root / name
    if not path.is_file():
        raise SystemExit(f"Required source missing: {name}")
    selected.append((path, name))
if any(name.startswith(".env") and name != ".env.example" for _, name in selected):
    raise SystemExit("Private configuration cannot be packaged")
args.destination.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(args.destination, "w", ZIP_DEFLATED) as package:
    for path, name in selected:
        package.write(path, name)
with ZipFile(args.destination) as package:
    if package.testzip() is not None:
        raise SystemExit("ZIP integrity failed")
    print(f"{args.destination.resolve()} | {len(package.namelist())} entries | {args.destination.stat().st_size} bytes | CRC OK")
    for forbidden in [".env.local", "node_modules/", "dist/", "recuperacao-local.js", "backup-pins-"]:
        if any(forbidden in name for name in package.namelist()):
            raise SystemExit(f"Forbidden file: {forbidden}")
