"""List, read and close the desktop app's problem reports (Help › Report a problem)
on swgtracker.com — the same rows as admin/bug_reports.php, via api/problem_reports.php.

Uses the admin API key in the desktop app's config.json (the repo copy in dev, else
~/.swgtracker/config.json) — the key is never printed.

    venv/bin/python build/bug_reports.py --list [--status-filter open|closed|all]
    venv/bin/python build/bug_reports.py --show 3 [--log 20000]   # note + app errors + failed requests + log tail
    venv/bin/python build/bug_reports.py --close 3                # closing notifies nobody
    venv/bin/python build/bug_reports.py --reopen 3
    venv/bin/python build/bug_reports.py ... --dry-run            # show what would be sent, send nothing
"""
import argparse
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

API = "https://swgtracker.com/api/problem_reports.php"
APP_VERSION = "0.15.3"   # header-key calls must announce a supported app version
ROOT = Path(__file__).resolve().parent.parent


def api_key() -> str:
    for p in (ROOT / "config.json", Path.home() / ".swgtracker" / "config.json"):
        if p.exists():
            cfg = json.loads(p.read_text())
            key = next((v for k, v in cfg.items() if "key" in k.lower() and isinstance(v, str) and len(v) > 10), "")
            if key:
                return key
    sys.exit("no API key found in config.json")


def call(method: str, data: dict | None = None, query: str = "") -> dict:
    req = urllib.request.Request(
        API + query, method=method,
        data=json.dumps(data).encode() if data is not None else None,
        headers={"X-API-Key": api_key(), "X-App-Version": APP_VERSION, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        sys.exit(f"HTTP {e.code}: {e.read()[:300].decode(errors='replace')}")


def indent(text: str) -> str:
    return "    " + str(text).strip().replace("\n", "\n    ")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--list", action="store_true", help="list reports (open by default)")
    g.add_argument("--show", type=int, metavar="ID", help="one report in full")
    g.add_argument("--close", type=int, metavar="ID")
    g.add_argument("--reopen", type=int, metavar="ID")
    ap.add_argument("--status-filter", choices=["open", "closed", "all"], default="open")
    ap.add_argument("--log", type=int, default=6000, help="with --show: characters of log tail (max 60000)")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    if a.list:
        reps = call("GET", query=f"?status={a.status_filter}").get("reports", [])
        if not reps:
            print(f"no {a.status_filter} reports")
        for b in reps:
            print(f"#{b['id']} [{b['status']}] {b['created']} · {b['user']} · {b['page']} · app {b['app_version']}"
                  f" · bundle {b['bundle']} · {b['platform']}" + (" · screenshot" if b.get("has_shot") else ""))
            print(indent(b["note"]))
        return

    if a.show is not None:
        b = call("GET", query=f"?id={a.show}&log={a.log}")["report"]
        print(f"#{b['id']} [{b['status']}] {b['created']} · {b['user']} · {b['page']} · app {b['app_version']}"
              f" · bundle {b['bundle']} · {b['platform']}" + (" · screenshot on the admin page" if b.get("has_shot") else ""))
        print(indent(b["note"]))
        for k, title in (("errors", "app errors"), ("failed", "failed requests")):
            print(f"\n--- {title} ---\n" + (indent(b[k]) if b.get(k) else "    (none)"))
        print("\n--- log tail ---\n" + b.get("log_tail", ""))
        return

    rid, act = (a.close, "close") if a.close is not None else (a.reopen, "reopen")
    payload = {"action": act, "id": rid}
    print(json.dumps(payload) if a.dry_run else json.dumps(call("POST", payload)))


if __name__ == "__main__":
    main()
