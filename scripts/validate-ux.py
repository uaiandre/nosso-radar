from pathlib import Path
import json
import os
import subprocess

root = Path(__file__).resolve().parents[1]
bun = Path.home() / ".aki/bin/bun.exe"
if not bun.is_file():
    raise SystemExit("Use the project commands on other machines; this runner uses the existing local Bun.")
checks = [
    ("types", ["node_modules/typescript/bin/tsc", "--noEmit", "--project", "tsconfig.json"]),
    ("unit", ["node_modules/vitest/vitest.mjs", "run", "--pool=threads", "--maxWorkers=1"]),
    ("sql-regression", ["supabase/tests/rls.test.mjs"]),
    ("build-no-config", ["node_modules/vite/bin/vite.js", "build", "--outDir", "dist"]),
    ("scan-no-config", ["scripts/check-dist.mjs"]),
]
reports = []
env = dict(os.environ)
env.pop("VITE_SUPABASE_URL", None)
env.pop("VITE_SUPABASE_PUBLISHABLE_KEY", None)
for label, args in checks:
    args[0] = str(root / args[0])
    result = subprocess.run([str(bun), "--no-env-file", "run", *args], cwd=root, env=env, capture_output=True, text=True, timeout=120)
    print(f"\n=== {label} ({result.returncode}) ===\n{result.stdout}\n{result.stderr}", flush=True)
    reports.append({"check": label, "exit": result.returncode, "stdout": result.stdout, "stderr": result.stderr})
    if result.returncode:
        break
(root / "tests/validation-ux-report.json").write_text(json.dumps(reports, ensure_ascii=False, indent=2), encoding="utf8")
raise SystemExit(0 if len(reports) == len(checks) and all(r["exit"] == 0 for r in reports) else 1)
