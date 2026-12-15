#!/usr/bin/env python3
"""
Publish a web bundle: zip web/, stamp a version, compute the sha, and deploy it
to swgtracker.com in one command via app/deploy.php.

    python3 build/publish_bundle.py --deploy --notes "..."   # build + push live
    python3 build/publish_bundle.py --list                   # active + stored versions
    python3 build/publish_bundle.py --activate 2026.07.08.1  # rollback / re-activate
    python3 build/publish_bundle.py                          # build only (manual upload)
    python3 build/publish_bundle.py --tag                    # also git-tag bundle-<version>
    python3 build/publish_bundle.py --notes-only --notes "a; b"  # preview stored notes, no build

Beta channel — players with Settings › "Get updates early (beta)" on read
app/bundle-manifest-beta.json, which follows the newest waiting beta and
otherwise mirrors the live manifest:
    python3 build/publish_bundle.py --deploy --beta --notes "..."  # beta testers only
    python3 build/publish_bundle.py --promote 2026.12.14.1         # beta -> everyone
    python3 build/publish_bundle.py --withdraw-beta 2026.12.14.1   # pull a bad beta
A normal --deploy of a newer version also makes every older beta live.

Deploy auth: "deploy_token" in config.json (matches bundle_deploy_token in the
site's config.php). Optional "deploy_url" overrides the endpoint for testing.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
import zipfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
OUT = ROOT / "build" / "dist_bundle"
BASE_URL = "https://swgtracker.com/app/bundles"
DEPLOY_URL = "https://swgtracker.com/app/deploy.php"
# Oldest shell able to run current bundles. Raise ONLY when the UI starts
# depending on new bridge APIs — NOT on every shell bump, or every bundle
# demands a shell newer than anyone runs.
MIN_SHELL = "0.11.15"
SKIP = {".DS_Store", "Thumbs.db"}


def deploy_conf() -> tuple[str, str]:
    """(url, token) from config.json — the same gitignored file as the API key."""
    try:
        cfg = json.loads((ROOT / "config.json").read_text())
    except (OSError, ValueError):
        cfg = {}
    return cfg.get("deploy_url") or DEPLOY_URL, cfg.get("deploy_token") or ""


def deploy_call(action: str, *, data=None, files=None):
    import requests
    url, token = deploy_conf()
    if not token:
        print("no deploy_token in config.json — add one (and bundle_deploy_token "
              "in the site's config.php)", file=sys.stderr)
        return None
    # swgt_ok cookie: the site's anti-scraper gate 418s cookie-less non-browser
    # requests to .php paths — this tool is one of them
    gate = {"swgt_ok": "1"}
    try:
        if action == "list":
            resp = requests.get(url, params={"action": "list"},
                                headers={"X-Deploy-Token": token}, cookies=gate, timeout=30)
        else:
            resp = requests.post(url, params={"action": action}, data=data or {},
                                 files=files, headers={"X-Deploy-Token": token}, cookies=gate, timeout=60)
        body = resp.json()
        if resp.status_code != 200:
            print(f"deploy error {resp.status_code}: {body.get('error')}", file=sys.stderr)
            return None
        return body
    except Exception as e:  # noqa: BLE001
        print(f"deploy failed: {e}", file=sys.stderr)
        return None


def auto_notes() -> str:
    """Bullet list of commit subjects since the last bundle-* tag — the
    default release notes when --notes isn't given."""
    def run(*cmd):
        return subprocess.run(cmd, capture_output=True, text=True, cwd=ROOT).stdout.strip()
    last = run("git", "describe", "--tags", "--match", "bundle-*", "--abbrev=0")
    log = run("git", "log", "--format=%s", f"{last}..HEAD") if last \
        else run("git", "log", "-8", "--format=%s")
    lines = []
    for subj in log.splitlines():
        subj = re.sub(r"^v[0-9.]+ — ", "", subj).strip()  # drop version prefixes
        # dev/tooling commits (ci:/chore:/docs:) stay out of user-facing notes
        if subj and not subj.lower().startswith(("merge", "bundle", "ci:", "chore:", "docs:")):
            lines.extend(re.split(r";\s+", subj))  # one commit often carries several '; ' changes
    return as_bullets(lines)


# app/deploy.php stores up to 8000 chars of notes (it was 1000 until 2026-11-02,
# which cut 2026.11.01.2's What's New off mid-sentence after 7 of 12 bullets)
NOTES_MAX = 7900


def as_bullets(lines: list[str]) -> str:
    """'• a\n• b' for the update chip / About / bundle-history. Every bullet is kept
    whole: if the list ever outgrows NOTES_MAX, whole bullets drop off the end and
    a final '• +N more' says so — never a silent mid-sentence cut."""
    lines = [l.strip().rstrip(".") for l in lines if l.strip()]
    if not lines:
        return "Minor fixes and improvements"
    kept: list[str] = []
    for i, line in enumerate(lines):
        rest = len(lines) - i - 1
        tail = f"\n• +{rest} more" if rest else ""
        candidate = "• " + "\n• ".join(kept + [line])
        if len(candidate) + len(tail) > NOTES_MAX:
            break
        kept.append(line)
    if not kept:  # one monster bullet — keep its start, but say it was cut
        return "• " + lines[0][:NOTES_MAX - 20].rstrip() + "…"
    text = "• " + "\n• ".join(kept)
    if len(kept) < len(lines):
        text += f"\n• +{len(lines) - len(kept)} more"
    return text


def split_message(message: str) -> list[str]:
    """ship.py's one-line '; '-separated message (optionally 'vX.Y.Z — ' prefixed) → clauses."""
    msg = "\n".join(l for l in message.strip().splitlines()
                    if not re.match(r"^\s*[A-Za-z][\w-]*-[Bb]y:\s", l)).strip()  # never ship git trailers
    return [c for c in re.split(r";\s+|\n+", re.sub(r"^v[0-9.]+ — ", "", msg)) if c.strip()]


def shell_version() -> str:
    m = re.search(r'APP_VERSION = "([^"]+)"', (ROOT / "run_web.py").read_text())
    return m.group(1) if m else "0"


def next_version() -> str:
    """today's date + serial: 2026.07.08.1, .2, ... (survives multiple pushes/day)"""
    stamp = date.today().strftime("%Y.%m.%d")
    existing = [p.name for p in OUT.glob(f"{stamp}.*.zip")] if OUT.exists() else []
    serials = [int(re.search(r"\.(\d+)\.zip$", n).group(1)) for n in existing
               if re.search(r"\.(\d+)\.zip$", n)]
    return f"{stamp}.{max(serials) + 1 if serials else 1}"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", help="override the generated version")
    ap.add_argument("--notes", default="", help="release note for the update chip")
    ap.add_argument("--min-shell", default="", help="minimum shell version (default: current)")
    ap.add_argument("--tag", action="store_true", help="git tag bundle-<version>")
    ap.add_argument("--deploy", action="store_true", help="upload + activate on swgtracker.com")
    ap.add_argument("--list", action="store_true", help="show active + stored versions")
    ap.add_argument("--activate", metavar="VERSION", help="re-activate a stored version (rollback)")
    ap.add_argument("--beta", action="store_true",
                    help="with --deploy: activate on the beta manifest only (opted-in players)")
    ap.add_argument("--promote", metavar="VERSION", help="make a waiting beta live for everyone")
    ap.add_argument("--withdraw-beta", metavar="VERSION",
                    help="pull a waiting beta; beta players fall back to the live bundle")
    ap.add_argument("--notes-only", action="store_true",
                    help="print the formatted notes (as the app will store them) and exit — "
                         "no bundle is built, nothing is uploaded")
    args = ap.parse_args()

    if args.notes_only:
        notes = (args.notes if args.notes.lstrip().startswith("•")
                 else as_bullets(split_message(args.notes)) if args.notes else auto_notes())
        print(notes)
        print(f"\n[{len(notes)} chars, {notes.count('•')} bullets — cap {NOTES_MAX}]")
        return 0

    if args.list:
        body = deploy_call("list")
        if body is None:
            return 1
        act = body.get("active") or {}
        beta = body.get("beta") or {}
        print(f"active: {act.get('bundle_version', '—')}  (published {act.get('published', '?')})")
        if beta.get("bundle_version") and beta.get("bundle_version") != act.get("bundle_version"):
            print(f"beta:   {beta['bundle_version']}  (published {beta.get('published', '?')})")
        for v in body.get("versions", []):
            mark = "*" if v["version"] == act.get("bundle_version") else \
                "β" if v["version"] == beta.get("bundle_version") else " "
            ch = v.get("channel") or ""
            ch = f"  [{ch}]" if ch and ch != "stable" else ""
            print(f"  {mark} {v['version']}  {v['size'] // 1024} KB  {v['uploaded']}{ch}")
        return 0

    if args.promote:
        body = deploy_call("promote", data={"version": args.promote})
        if body is None:
            return 1
        m = body.get("manifest") or {}
        print(f"PROMOTED {m.get('bundle_version', args.promote)} — live for everyone; "
              "clients pick it up on their next check")
        if m.get("notes"):
            print("notes:")
            for line in str(m["notes"]).splitlines():
                print(f"  {line}")
        return 0

    if args.withdraw_beta:
        body = deploy_call("withdraw_beta", data={"version": args.withdraw_beta})
        if body is None:
            return 1
        back = (body.get("beta") or {}).get("bundle_version", "?")
        print(f"withdrew {body.get('version')} — the beta manifest is back on {back}. "
              "Players who already installed it keep it until a newer version ships.")
        return 0

    if args.beta and args.activate:
        print("--beta can't re-activate; use --promote or --withdraw-beta", file=sys.stderr)
        return 1

    if args.activate:
        body = deploy_call("activate", data={"version": args.activate})
        if body is None:
            return 1
        print(f"activated {body.get('version')} — clients pick it up on their next check")
        return 0

    version = args.version or next_version()
    min_shell = args.min_shell or MIN_SHELL
    if args.notes and not args.notes.lstrip().startswith("•"):
        # ship.py hands over its one-line '; '-separated message — same bullets as Discord
        args.notes = as_bullets(split_message(args.notes))
    if args.deploy and not args.notes:
        args.notes = auto_notes()
        print("notes (from git):")
        for line in args.notes.splitlines():
            print(f"  {line}")
    OUT.mkdir(parents=True, exist_ok=True)

    zpath = OUT / f"{version}.zip"
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(WEB.rglob("*")):
            if f.is_file() and f.name not in SKIP:
                if f.name == "index.html" and f.parent == WEB:
                    # cache-bust: hot-applied bundles reload the SAME file paths,
                    # and WKWebView happily serves last bundle's css/js from memory
                    # cache. A per-version query string makes every asset URL new.
                    html = f.read_text(encoding="utf-8")
                    html = re.sub(r'((?:href|src)="(?:css|js)/[^"?]+)"',
                                  rf'\1?v={version}"', html)
                    z.writestr(f"web/{f.relative_to(WEB)}", html)
                else:
                    z.write(f, f"web/{f.relative_to(WEB)}")

    sha = hashlib.sha256(zpath.read_bytes()).hexdigest()
    manifest = {
        "bundle_version": version,
        "sha256": sha,
        "url": f"{BASE_URL}/{version}.zip",
        "min_shell": min_shell,
        "notes": args.notes,
    }
    mpath = OUT / "bundle-manifest.json"
    mpath.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    if args.tag:
        subprocess.run(["git", "tag", "-f", f"bundle-{version}"], cwd=ROOT, check=False)

    kb = zpath.stat().st_size // 1024
    print(f"bundle  {zpath}  ({kb} KB)")
    print(f"sha256  {sha}")
    print(f"manifest {mpath}")
    if args.deploy:
        # upload_beta is its own action, so a site without beta support answers
        # 'Unknown action' instead of quietly putting the beta live for everyone
        body = deploy_call("upload_beta" if args.beta else "upload", data={
            "version": version, "sha256": sha,
            "min_shell": min_shell, "notes": args.notes,
        }, files={"bundle": (zpath.name, zpath.read_bytes(), "application/zip")})
        if body is None:
            return 1
        # tagged for betas too: their notes stay in the release history and go
        # public when they're promoted (or a newer live release supersedes them)
        subprocess.run(["git", "tag", "-f", f"bundle-{version}"], cwd=ROOT, check=False)
        if args.beta:
            print(f"\nDEPLOYED (BETA) — {body['manifest']['url']}")
            print(f"beta players pick it up within minutes; everyone: --promote {version}, "
                  f"or pull it: --withdraw-beta {version}")
            return 0
        print(f"\nDEPLOYED — {body['manifest']['url']}")
        print("clients pick it up within 4h (or on next launch); "
              f"rollback: --activate <previous>")
        return 0

    if args.beta:
        print("\n(dry run) --beta: add --deploy to upload this to the beta channel only")
        return 0
    print("\nmanual upload:")
    print(f"  {zpath.name}  ->  swgtracker.com/app/bundles/{zpath.name}")
    print(f"  bundle-manifest.json  ->  swgtracker.com/app/bundle-manifest.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
